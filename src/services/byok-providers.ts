/**
 * Direct browser clients (and stateless proxy fallback for CORS-blocked APIs)
 * powered by user-supplied BYOK keys from `src/services/byok-keys.ts`.
 *
 * - AI providers (OpenRouter, Gemini, OpenAI, Anthropic, Ollama) call the
 *   provider directly from the browser — the user's key never touches our
 *   backend.
 * - Direct news & data APIs (GNews, Guardian, Tavily, EIA, NASA FIRMS) also
 *   run browser-direct.
 * - CORS-blocked news APIs (Brave Search, NewsAPI) route through the stateless
 *   allowlisted `/api/byok-proxy` endpoint with `Cache-Control: private, no-store`.
 */

import {
  getActiveByokAiProvider,
  getActiveByokNewsProvider,
  getByokProviderConfig,
  getByokProviderMeta,
  type ByokAiProviderId,
  type ByokNewsProviderId,
  type ByokProviderEntry,
  type ByokProviderId,
} from './byok-keys';

export interface ByokAiCompletionRequest {
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
  providerId?: ByokAiProviderId;
  signal?: AbortSignal;
}

export interface ByokAiCompletionResult {
  text: string;
  provider: ByokAiProviderId;
  providerLabel: string;
  model: string;
  latencyMs: number;
}

export interface ByokNewsArticle {
  title: string;
  url: string;
  source: string;
  publishedAt: string | null;
  snippet: string;
  provider: ByokNewsProviderId;
}

export interface ByokConnectionTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
}

const DEFAULT_TIMEOUT_MS = 22_000;

function mergeSignal(external: AbortSignal | undefined, timeoutMs = DEFAULT_TIMEOUT_MS): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!external) return timeout;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([external, timeout]);
  }
  return external;
}

async function readErrorSummary(resp: Response): Promise<string> {
  try {
    const text = await resp.text();
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      const nested = json.error as Record<string, unknown> | string | undefined;
      if (typeof nested === 'string' && nested.trim()) return nested.trim().slice(0, 180);
      if (nested && typeof nested === 'object' && typeof nested.message === 'string') {
        return nested.message.trim().slice(0, 180);
      }
      if (typeof json.message === 'string' && json.message.trim()) return json.message.trim().slice(0, 180);
    } catch {
      /* non-JSON body */
    }
    if (text.trim()) return text.trim().slice(0, 160);
  } catch {
    /* ignore body read failure */
  }
  return `HTTP ${resp.status}`;
}

function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

// ── AI Completions ───────────────────────────────────────────────────────────

async function callOpenAiCompatible(
  url: string,
  headers: Record<string, string>,
  model: string,
  req: ByokAiCompletionRequest,
): Promise<string> {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      model,
      temperature: req.temperature ?? 0.25,
      max_tokens: req.maxTokens ?? 450,
      messages: [
        { role: 'system', content: req.systemPrompt },
        { role: 'user', content: req.userPrompt },
      ],
    }),
    signal: mergeSignal(req.signal),
  });
  if (!resp.ok) {
    throw new Error(await readErrorSummary(resp));
  }
  const data = await resp.json() as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error('Model returned an empty response.');
  return content;
}

async function callGemini(
  apiKey: string,
  model: string,
  req: ByokAiCompletionRequest,
): Promise<string> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: req.systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: req.userPrompt }] }],
      generationConfig: {
        temperature: req.temperature ?? 0.25,
        maxOutputTokens: req.maxTokens ?? 450,
      },
    }),
    signal: mergeSignal(req.signal),
  });
  if (!resp.ok) {
    throw new Error(await readErrorSummary(resp));
  }
  const data = await resp.json() as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('').trim();
  if (!text) throw new Error('Gemini returned an empty response.');
  return text;
}

async function callAnthropic(
  apiKey: string,
  model: string,
  req: ByokAiCompletionRequest,
): Promise<string> {
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model,
      max_tokens: req.maxTokens ?? 450,
      temperature: req.temperature ?? 0.25,
      system: req.systemPrompt,
      messages: [{ role: 'user', content: req.userPrompt }],
    }),
    signal: mergeSignal(req.signal),
  });
  if (!resp.ok) {
    throw new Error(await readErrorSummary(resp));
  }
  const data = await resp.json() as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = data.content?.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('').trim();
  if (!text) throw new Error('Claude returned an empty response.');
  return text;
}

async function dispatchAiProvider(
  id: ByokAiProviderId,
  entry: ByokProviderEntry,
  req: ByokAiCompletionRequest,
): Promise<ByokAiCompletionResult> {
  const meta = getByokProviderMeta(id);
  const model = entry.model || meta.defaultModel || 'gpt-4o-mini';
  const start = Date.now();
  let text: string;

  if (id === 'openrouter') {
    const referer = typeof window !== 'undefined' ? window.location.origin : 'https://nucmonitor.app';
    text = await callOpenAiCompatible(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        Authorization: `Bearer ${entry.apiKey}`,
        'HTTP-Referer': referer,
        'X-Title': 'NucMonitor',
      },
      model,
      req,
    );
  } else if (id === 'openai') {
    text = await callOpenAiCompatible(
      'https://api.openai.com/v1/chat/completions',
      { Authorization: `Bearer ${entry.apiKey}` },
      model,
      req,
    );
  } else if (id === 'gemini') {
    text = await callGemini(entry.apiKey, model, req);
  } else if (id === 'anthropic') {
    text = await callAnthropic(entry.apiKey, model, req);
  } else {
    const baseUrl = (entry.baseUrl || meta.defaultBaseUrl || 'http://localhost:11434').replace(/\/+$/, '');
    const headers: Record<string, string> = entry.apiKey ? { Authorization: `Bearer ${entry.apiKey}` } : {};
    text = await callOpenAiCompatible(`${baseUrl}/v1/chat/completions`, headers, model, req);
  }

  return {
    text,
    provider: id,
    providerLabel: meta.shortLabel,
    model,
    latencyMs: Math.max(1, Date.now() - start),
  };
}

export async function runByokAiCompletion(req: ByokAiCompletionRequest): Promise<ByokAiCompletionResult | null> {
  const selected = req.providerId
    ? (() => {
        const entry = getByokProviderConfig(req.providerId);
        return entry ? { id: req.providerId, entry } : null;
      })()
    : getActiveByokAiProvider();
  if (!selected) return null;
  return dispatchAiProvider(selected.id, selected.entry, req);
}

// ── News & Research Search ───────────────────────────────────────────────────

export async function searchByokNews(
  query: string,
  options: { maxResults?: number; providerId?: ByokNewsProviderId; signal?: AbortSignal } = {},
): Promise<{ provider: ByokNewsProviderId; providerLabel: string; articles: ByokNewsArticle[] } | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const selected = options.providerId
    ? (() => {
        const entry = getByokProviderConfig(options.providerId);
        return entry ? { id: options.providerId, entry, meta: getByokProviderMeta(options.providerId) } : null;
      })()
    : getActiveByokNewsProvider();
  if (!selected) return null;

  const maxResults = Math.max(1, Math.min(10, options.maxResults ?? 6));
  const signal = mergeSignal(options.signal, 15_000);
  const { id, entry, meta } = selected;

  if (id === 'gnews') {
    const url = `https://gnews.io/api/v4/search?q=${encodeURIComponent(trimmed)}&lang=en&max=${maxResults}&apikey=${encodeURIComponent(entry.apiKey)}`;
    const resp = await fetch(url, { signal });
    if (!resp.ok) throw new Error(await readErrorSummary(resp));
    const data = await resp.json() as {
      articles?: Array<{ title?: string; url?: string; description?: string; publishedAt?: string; source?: { name?: string } }>;
    };
    const articles: ByokNewsArticle[] = (data.articles ?? [])
      .map((a): ByokNewsArticle | null => {
        const href = safeHttpUrl(a.url);
        if (!href || !a.title) return null;
        return {
          title: a.title.trim(),
          url: href,
          source: a.source?.name?.trim() || 'GNews',
          publishedAt: a.publishedAt ?? null,
          snippet: (a.description ?? '').trim().slice(0, 220),
          provider: id,
        };
      })
      .filter((x): x is ByokNewsArticle => x !== null);
    return { provider: id, providerLabel: meta.shortLabel, articles };
  }

  if (id === 'guardian') {
    const url = `https://content.guardianapis.com/search?q=${encodeURIComponent(trimmed)}&page-size=${maxResults}&order-by=newest&show-fields=trailText&api-key=${encodeURIComponent(entry.apiKey)}`;
    const resp = await fetch(url, { signal });
    if (!resp.ok) throw new Error(await readErrorSummary(resp));
    const data = await resp.json() as {
      response?: { results?: Array<{ webTitle?: string; webUrl?: string; webPublicationDate?: string; fields?: { trailText?: string } }> };
    };
    const articles: ByokNewsArticle[] = (data.response?.results ?? [])
      .map((a): ByokNewsArticle | null => {
        const href = safeHttpUrl(a.webUrl);
        if (!href || !a.webTitle) return null;
        return {
          title: a.webTitle.trim(),
          url: href,
          source: 'The Guardian',
          publishedAt: a.webPublicationDate ?? null,
          snippet: (a.fields?.trailText ?? '').replace(/<[^>]+>/g, '').trim().slice(0, 220),
          provider: id,
        };
      })
      .filter((x): x is ByokNewsArticle => x !== null);
    return { provider: id, providerLabel: meta.shortLabel, articles };
  }

  if (id === 'tavily') {
    const resp = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: entry.apiKey,
        query: trimmed,
        topic: 'news',
        max_results: maxResults,
        search_depth: 'basic',
      }),
      signal,
    });
    if (!resp.ok) throw new Error(await readErrorSummary(resp));
    const data = await resp.json() as {
      results?: Array<{ title?: string; url?: string; content?: string; published_date?: string }>;
    };
    const articles: ByokNewsArticle[] = (data.results ?? [])
      .map((a): ByokNewsArticle | null => {
        const href = safeHttpUrl(a.url);
        if (!href || !a.title) return null;
        let host = 'Tavily';
        try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
        return {
          title: a.title.trim(),
          url: href,
          source: host,
          publishedAt: a.published_date ?? null,
          snippet: (a.content ?? '').trim().slice(0, 220),
          provider: id,
        };
      })
      .filter((x): x is ByokNewsArticle => x !== null);
    return { provider: id, providerLabel: meta.shortLabel, articles };
  }

  // CORS-blocked providers (Brave Search, NewsAPI) route through stateless /api/byok-proxy
  const resp = await fetch('/api/byok-proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: id,
      apiKey: entry.apiKey,
      query: trimmed,
      maxResults,
    }),
    signal,
  });
  if (!resp.ok) throw new Error(await readErrorSummary(resp));
  const payload = await resp.json() as { articles?: ByokNewsArticle[] };
  const articles = (payload.articles ?? [])
    .filter((a) => Boolean(safeHttpUrl(a.url) && a.title))
    .map((a) => ({ ...a, provider: id }));
  return { provider: id, providerLabel: meta.shortLabel, articles };
}

// ── Connection Testing ───────────────────────────────────────────────────────

export async function testByokProvider(
  id: ByokProviderId,
  override?: { apiKey: string; model?: string; baseUrl?: string },
): Promise<ByokConnectionTestResult> {
  const start = Date.now();
  const meta = getByokProviderMeta(id);
  const stored = getByokProviderConfig(id);
  const entry: ByokProviderEntry | null = override
    ? {
        apiKey: override.apiKey.trim(),
        model: override.model?.trim() || meta.defaultModel,
        baseUrl: override.baseUrl?.trim() || meta.defaultBaseUrl,
        updatedAt: Date.now(),
      }
    : stored;

  if (!entry || (!meta.keyOptional && !entry.apiKey)) {
    return { ok: false, message: 'Enter an API key before testing.', latencyMs: 0 };
  }

  try {
    if (meta.category === 'ai') {
      const res = await dispatchAiProvider(id as ByokAiProviderId, entry, {
        systemPrompt: 'Respond with exactly OK.',
        userPrompt: 'Ping',
        maxTokens: 12,
        temperature: 0,
      });
      return {
        ok: true,
        message: `Connected (${res.model}) in ${res.latencyMs} ms`,
        latencyMs: res.latencyMs,
      };
    }

    if (id === 'eia') {
      const url = `https://api.eia.gov/v2/electricity/rto/fuel-type-data/data/?api_key=${encodeURIComponent(entry.apiKey)}&frequency=hourly&data[0]=value&facets[fueltype][]=NUC&sort[0][column]=period&sort[0][direction]=desc&length=1`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      if (!resp.ok) throw new Error(await readErrorSummary(resp));
      const data = await resp.json() as { response?: { data?: Array<{ period?: string; value?: number | string }> } };
      const row = data.response?.data?.[0];
      const latencyMs = Math.max(1, Date.now() - start);
      return {
        ok: true,
        message: row?.period ? `Connected · latest EIA-930 nuclear record ${row.period}` : `Connected in ${latencyMs} ms`,
        latencyMs,
      };
    }

    if (id === 'nasaFirms') {
      const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(entry.apiKey)}/VIIRS_SNPP_NRT/-125,24,-66,50/1`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      if (!resp.ok) throw new Error(await readErrorSummary(resp));
      const csv = await resp.text();
      if (/invalid\s+map_key/i.test(csv)) {
        return { ok: false, message: 'NASA FIRMS rejected this MAP_KEY.', latencyMs: Date.now() - start };
      }
      const rows = Math.max(0, csv.trim().split('\n').length - 1);
      const latencyMs = Math.max(1, Date.now() - start);
      return { ok: true, message: `Connected · ${rows} US VIIRS detections (24 h)`, latencyMs };
    }

    // News providers
    const newsRes = await searchByokNews('nuclear reactor NRC', {
      maxResults: 2,
      providerId: id as ByokNewsProviderId,
    }).catch(async () => {
      // Allow testing unsaved override directly for news providers
      if (id === 'gnews') {
        const resp = await fetch(
          `https://gnews.io/api/v4/search?q=nuclear&lang=en&max=1&apikey=${encodeURIComponent(entry.apiKey)}`,
          { signal: AbortSignal.timeout(12_000) },
        );
        if (!resp.ok) throw new Error(await readErrorSummary(resp));
        return { articles: [{}] };
      }
      if (id === 'guardian') {
        const resp = await fetch(
          `https://content.guardianapis.com/search?q=nuclear&page-size=1&api-key=${encodeURIComponent(entry.apiKey)}`,
          { signal: AbortSignal.timeout(12_000) },
        );
        if (!resp.ok) throw new Error(await readErrorSummary(resp));
        return { articles: [{}] };
      }
      if (id === 'tavily') {
        const resp = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ api_key: entry.apiKey, query: 'nuclear reactor NRC', max_results: 1 }),
          signal: AbortSignal.timeout(12_000),
        });
        if (!resp.ok) throw new Error(await readErrorSummary(resp));
        return { articles: [{}] };
      }
      const resp = await fetch('/api/byok-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: id, apiKey: entry.apiKey, query: 'nuclear reactor NRC', maxResults: 2 }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!resp.ok) throw new Error(await readErrorSummary(resp));
      return await resp.json() as { articles: unknown[] };
    });

    const latencyMs = Math.max(1, Date.now() - start);
    const count = newsRes?.articles?.length ?? 0;
    return { ok: true, message: `Connected · returned ${count} result${count === 1 ? '' : 's'} (${latencyMs} ms)`, latencyMs };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Connection failed';
    return { ok: false, message: msg, latencyMs: Math.max(1, Date.now() - start) };
  }
}
