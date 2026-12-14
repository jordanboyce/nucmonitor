// @ts-expect-error — JS module, no declaration file
import { getCorsHeaders, isDisallowedOrigin } from './_cors.js';
// @ts-expect-error — JS module, no declaration file
import { checkRateLimit } from './_rate-limit.js';
// @ts-expect-error — JS module, no declaration file
import { jsonResponse } from './_json-response.js';

export const config = { runtime: 'edge' };

/**
 * Stateless BYOK pass-through proxy for the two CORS-blocked news search
 * providers (`brave` and `newsapi`).
 *
 * Security invariants:
 * - Strictly allowlists ONLY Brave Search API and NewsAPI.org — never a generic
 *   SSRF proxy.
 * - Never logs, persists, or caches the caller's API key.
 * - Always returns `Cache-Control: private, no-store`.
 */

const FETCH_TIMEOUT_MS = 10_000;
const USER_AGENT = 'NucMonitor/1.0 (+https://github.com/jordanboyce/nucmonitor)';
const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store' };

interface ProxyArticle {
  title: string;
  url: string;
  source: string;
  publishedAt: string | null;
  snippet: string;
}

function safeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

export default async function handler(req: Request): Promise<Response> {
  const corsHeaders = getCorsHeaders(req, 'POST, OPTIONS');

  if (isDisallowedOrigin(req)) {
    return jsonResponse({ error: 'Origin not allowed' }, 403, { ...corsHeaders, ...PRIVATE_HEADERS });
  }
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...corsHeaders, ...PRIVATE_HEADERS } });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, { ...corsHeaders, ...PRIVATE_HEADERS });
  }

  const rateLimited = await checkRateLimit(req, corsHeaders, 'byok-proxy');
  if (rateLimited) return rateLimited;

  let body: { provider?: unknown; apiKey?: unknown; query?: unknown; maxResults?: unknown };
  try {
    body = await req.json() as typeof body;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400, { ...corsHeaders, ...PRIVATE_HEADERS });
  }

  const provider = typeof body.provider === 'string' ? body.provider : '';
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  const query = typeof body.query === 'string' ? body.query.trim().slice(0, 200) : '';
  const maxResults = Math.max(1, Math.min(10, Number(body.maxResults) || 6));

  if (provider !== 'brave' && provider !== 'newsapi') {
    return jsonResponse({ error: 'Unsupported provider' }, 400, { ...corsHeaders, ...PRIVATE_HEADERS });
  }
  if (apiKey.length < 4 || apiKey.length > 512) {
    return jsonResponse({ error: 'Invalid API key' }, 400, { ...corsHeaders, ...PRIVATE_HEADERS });
  }
  if (!query) {
    return jsonResponse({ error: 'Query is required' }, 400, { ...corsHeaders, ...PRIVATE_HEADERS });
  }

  try {
    let articles: ProxyArticle[] = [];

    if (provider === 'brave') {
      const url = `https://api.search.brave.com/res/v1/news/search?q=${encodeURIComponent(query)}&count=${maxResults}`;
      const resp = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          'X-Subscription-Token': apiKey,
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!resp.ok) {
        return jsonResponse({ error: `Brave Search returned HTTP ${resp.status}` }, resp.status, { ...corsHeaders, ...PRIVATE_HEADERS });
      }
      const data = await resp.json() as {
        results?: Array<{ title?: string; url?: string; description?: string; age?: string; meta_url?: { hostname?: string } }>;
      };
      articles = (data.results ?? [])
        .map((r): ProxyArticle | null => {
          const href = safeUrl(r.url);
          if (!href || !r.title) return null;
          return {
            title: r.title.trim(),
            url: href,
            source: r.meta_url?.hostname?.replace(/^www\./, '') || 'Brave News',
            publishedAt: r.age ?? null,
            snippet: (r.description ?? '').replace(/<[^>]+>/g, '').trim().slice(0, 220),
          };
        })
        .filter((x): x is ProxyArticle => x !== null);
    } else {
      const url = `https://newsapi.org/v2/everything?q=${encodeURIComponent(query)}&language=en&sortBy=publishedAt&pageSize=${maxResults}`;
      const resp = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          'X-Api-Key': apiKey,
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!resp.ok) {
        return jsonResponse({ error: `NewsAPI returned HTTP ${resp.status}` }, resp.status, { ...corsHeaders, ...PRIVATE_HEADERS });
      }
      const data = await resp.json() as {
        articles?: Array<{ title?: string; url?: string; description?: string; publishedAt?: string; source?: { name?: string } }>;
      };
      articles = (data.articles ?? [])
        .map((r): ProxyArticle | null => {
          const href = safeUrl(r.url);
          if (!href || !r.title || r.title === '[Removed]') return null;
          return {
            title: r.title.trim(),
            url: href,
            source: r.source?.name?.trim() || 'NewsAPI',
            publishedAt: r.publishedAt ?? null,
            snippet: (r.description ?? '').trim().slice(0, 220),
          };
        })
        .filter((x): x is ProxyArticle => x !== null);
    }

    return jsonResponse({ provider, articles }, 200, { ...corsHeaders, ...PRIVATE_HEADERS });
  } catch {
    return jsonResponse({ error: 'Upstream provider request failed or timed out' }, 502, { ...corsHeaders, ...PRIVATE_HEADERS });
  }
}
