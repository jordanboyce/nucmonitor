/**
 * Browser-local Bring Your Own Key (BYOK) vault for NucMonitor.
 *
 * Keys are stored exclusively in the user's own browser (`localStorage` by
 * default, or `sessionStorage` when "Session only" is enabled for shared/work
 * machines). The storage key is deliberately excluded from `SETTINGS_KEYS` and
 * `CLOUD_SYNC_KEYS`, so user API keys are never synced to a server or bundled
 * into exported settings files.
 */

import {
  safeSessionStorageGet,
  safeSessionStorageRemove,
  safeSessionStorageSet,
  safeStorageGet,
  safeStorageRemove,
  safeStorageSet,
} from '@/utils/safe-storage';

export const BYOK_STORAGE_KEY = 'nucmonitor-byok-keys-v1';
export const BYOK_MODE_KEY = 'nucmonitor-byok-storage-mode-v1';
export const BYOK_CHANGED_EVENT = 'nucmonitor:byok-keys-changed';

export type ByokStorageMode = 'local' | 'session';
export type ByokCategory = 'ai' | 'news' | 'data';

export type ByokAiProviderId = 'openrouter' | 'openai' | 'anthropic' | 'gemini' | 'ollama';
export type ByokNewsProviderId = 'gnews' | 'guardian' | 'tavily' | 'brave' | 'newsapi';
export type ByokDataProviderId = 'eia' | 'nasaFirms';
export type ByokProviderId = ByokAiProviderId | ByokNewsProviderId | ByokDataProviderId;

export interface ByokProviderMeta {
  id: ByokProviderId;
  category: ByokCategory;
  name: string;
  shortLabel: string;
  description: string;
  unlocks: string;
  signupUrl: string;
  signupLabel: string;
  keyPlaceholder: string;
  /** True when the provider runs directly from the browser (CORS-enabled). */
  directBrowser: boolean;
  /** True when an optional model selector/input applies (AI providers). */
  supportsModel?: boolean;
  defaultModel?: string;
  suggestedModels?: readonly string[];
  /** True when a custom endpoint URL replaces/accompanies an API key (Ollama). */
  supportsBaseUrl?: boolean;
  defaultBaseUrl?: string;
  /** True when an API key is optional (e.g., local Ollama). */
  keyOptional?: boolean;
}

export const BYOK_PROVIDERS: readonly ByokProviderMeta[] = [
  // ── AI Providers ──────────────────────────────────────────────────────────
  {
    id: 'openrouter',
    category: 'ai',
    name: 'OpenRouter',
    shortLabel: 'OpenRouter',
    description: 'One key for Claude, GPT, Gemini, Llama & DeepSeek. Runs directly from your browser.',
    unlocks: 'AI Fleet Morning Brief, NRC Event Explainers, Headline Summaries & Sim SRO Debrief',
    signupUrl: 'https://openrouter.ai/keys',
    signupLabel: 'Get key at openrouter.ai',
    keyPlaceholder: 'sk-or-v1-...',
    directBrowser: true,
    supportsModel: true,
    defaultModel: 'google/gemini-2.5-flash',
    suggestedModels: [
      'google/gemini-2.5-flash',
      'anthropic/claude-sonnet-4',
      'openai/gpt-4o-mini',
      'meta-llama/llama-3.3-70b-instruct',
    ],
  },
  {
    id: 'gemini',
    category: 'ai',
    name: 'Google Gemini',
    shortLabel: 'Gemini',
    description: 'Generous free tier via Google AI Studio. Calls Google directly from your browser.',
    unlocks: 'AI Fleet Morning Brief, NRC Event Explainers, Headline Summaries & Sim SRO Debrief',
    signupUrl: 'https://aistudio.google.com/apikey',
    signupLabel: 'Get free key at AI Studio',
    keyPlaceholder: 'AIzaSy...',
    directBrowser: true,
    supportsModel: true,
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
  },
  {
    id: 'openai',
    category: 'ai',
    name: 'OpenAI',
    shortLabel: 'OpenAI',
    description: 'Direct browser calls to GPT-4o / GPT-4.1 models using your own OpenAI API key.',
    unlocks: 'AI Fleet Morning Brief, NRC Event Explainers, Headline Summaries & Sim SRO Debrief',
    signupUrl: 'https://platform.openai.com/api-keys',
    signupLabel: 'Get key at platform.openai.com',
    keyPlaceholder: 'sk-proj-...',
    directBrowser: true,
    supportsModel: true,
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1'],
  },
  {
    id: 'anthropic',
    category: 'ai',
    name: 'Anthropic Claude',
    shortLabel: 'Claude',
    description: 'Direct browser access to Claude models via Anthropic API.',
    unlocks: 'AI Fleet Morning Brief, NRC Event Explainers, Headline Summaries & Sim SRO Debrief',
    signupUrl: 'https://console.anthropic.com/settings/keys',
    signupLabel: 'Get key at console.anthropic.com',
    keyPlaceholder: 'sk-ant-...',
    directBrowser: true,
    supportsModel: true,
    defaultModel: 'claude-sonnet-4-20250514',
    suggestedModels: ['claude-sonnet-4-20250514', 'claude-3-5-haiku-latest'],
  },
  {
    id: 'ollama',
    category: 'ai',
    name: 'Local Ollama / LM Studio',
    shortLabel: 'Local LLM',
    description: '100% private local model via OpenAI-compatible HTTP endpoint (enable CORS in Ollama).',
    unlocks: 'Offline/local AI Fleet Briefs, ENR Explainers & Sim SRO Debrief',
    signupUrl: 'https://ollama.com/',
    signupLabel: 'Install Ollama',
    keyPlaceholder: 'Optional bearer token (leave blank for local Ollama)',
    directBrowser: true,
    supportsModel: true,
    defaultModel: 'llama3.2',
    suggestedModels: ['llama3.2', 'qwen2.5:7b', 'mistral', 'gemma3:4b'],
    supportsBaseUrl: true,
    defaultBaseUrl: 'http://localhost:11434',
    keyOptional: true,
  },

  // ── News & Search Providers ───────────────────────────────────────────────
  {
    id: 'gnews',
    category: 'news',
    name: 'GNews API',
    shortLabel: 'GNews',
    description: 'Clean, structured news search (100 free requests/day). Runs directly from your browser.',
    unlocks: 'On-demand facility news search inside any US nuclear site card',
    signupUrl: 'https://gnews.io/',
    signupLabel: 'Get free key at gnews.io',
    keyPlaceholder: 'GNews API token',
    directBrowser: true,
  },
  {
    id: 'guardian',
    category: 'news',
    name: 'The Guardian Open Platform',
    shortLabel: 'Guardian',
    description: 'Free developer key for full-text energy & nuclear journalism search.',
    unlocks: 'On-demand facility & policy news search directly from your browser',
    signupUrl: 'https://open-platform.theguardian.com/access/',
    signupLabel: 'Get free key at Guardian Open Platform',
    keyPlaceholder: 'Guardian API key (or "test")',
    directBrowser: true,
  },
  {
    id: 'tavily',
    category: 'news',
    name: 'Tavily Web & News Search',
    shortLabel: 'Tavily',
    description: 'High-signal technical & news search API (1,000 free credits/month). Direct browser CORS.',
    unlocks: 'Deep facility & regulatory news search with clean article snippets',
    signupUrl: 'https://app.tavily.com/',
    signupLabel: 'Get free key at tavily.com',
    keyPlaceholder: 'tvly-...',
    directBrowser: true,
  },
  {
    id: 'brave',
    category: 'news',
    name: 'Brave Search API',
    shortLabel: 'Brave Search',
    description: 'Independent news search index via stateless pass-through proxy (key never logged or cached).',
    unlocks: 'Facility-specific & nuclear industry news search',
    signupUrl: 'https://api.search.brave.com/',
    signupLabel: 'Get key at api.search.brave.com',
    keyPlaceholder: 'BSA...',
    directBrowser: false,
  },
  {
    id: 'newsapi',
    category: 'news',
    name: 'NewsAPI.org',
    shortLabel: 'NewsAPI',
    description: 'Broad global news index via stateless pass-through proxy (key never logged or cached).',
    unlocks: 'Facility-specific & nuclear industry news search',
    signupUrl: 'https://newsapi.org/register',
    signupLabel: 'Get key at newsapi.org',
    keyPlaceholder: '32-character hex API key',
    directBrowser: false,
  },

  // ── Free Federal Data Keys ────────────────────────────────────────────────
  {
    id: 'eia',
    category: 'data',
    name: 'U.S. EIA Open Data API v2',
    shortLabel: 'EIA-930',
    description: 'Free federal API key. Calls api.eia.gov directly for live US nuclear generation & grid demand.',
    unlocks: 'Live EIA-930 hourly US nuclear generation & regional grid demand in Grid Alerts',
    signupUrl: 'https://www.eia.gov/opendata/register.php',
    signupLabel: 'Get free key at eia.gov',
    keyPlaceholder: '40-character EIA API key',
    directBrowser: true,
  },
  {
    id: 'nasaFirms',
    category: 'data',
    name: 'NASA FIRMS Map Key',
    shortLabel: 'NASA FIRMS',
    description: 'Free NASA Earthdata key. Calls firms.modaps.eosdis.nasa.gov directly for US VIIRS wildfire hotspots.',
    unlocks: 'Live satellite wildfire detections correlated to 10/50-mile nuclear EPZs',
    signupUrl: 'https://firms.modaps.eosdis.nasa.gov/api/map_key/',
    signupLabel: 'Get free MAP_KEY at NASA FIRMS',
    keyPlaceholder: '32-character NASA FIRMS MAP_KEY',
    directBrowser: true,
  },
];

export const BYOK_AI_PROVIDER_IDS: readonly ByokAiProviderId[] = [
  'openrouter',
  'gemini',
  'openai',
  'anthropic',
  'ollama',
];

export const BYOK_NEWS_PROVIDER_IDS: readonly ByokNewsProviderId[] = [
  'gnews',
  'tavily',
  'guardian',
  'brave',
  'newsapi',
];

export interface ByokProviderEntry {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  updatedAt: number;
}

export interface ByokStoreSnapshot {
  version: 1;
  preferredAiProvider?: ByokAiProviderId;
  preferredNewsProvider?: ByokNewsProviderId;
  providers: Partial<Record<ByokProviderId, ByokProviderEntry>>;
}

const VALID_PROVIDER_IDS = new Set<string>(BYOK_PROVIDERS.map((p) => p.id));

export function getByokProviderMeta(id: ByokProviderId): ByokProviderMeta {
  return BYOK_PROVIDERS.find((p) => p.id === id) ?? BYOK_PROVIDERS[0]!;
}

export function getByokStorageMode(): ByokStorageMode {
  const raw = safeStorageGet(BYOK_MODE_KEY);
  return raw === 'session' ? 'session' : 'local';
}

function readRawStore(mode: ByokStorageMode): string | null {
  return mode === 'session'
    ? safeSessionStorageGet(BYOK_STORAGE_KEY)
    : safeStorageGet(BYOK_STORAGE_KEY);
}

function writeRawStore(mode: ByokStorageMode, value: string): void {
  if (mode === 'session') {
    safeSessionStorageSet(BYOK_STORAGE_KEY, value);
    safeStorageRemove(BYOK_STORAGE_KEY);
  } else {
    safeStorageSet(BYOK_STORAGE_KEY, value);
    safeSessionStorageRemove(BYOK_STORAGE_KEY);
  }
}

function emptyStore(): ByokStoreSnapshot {
  return { version: 1, providers: {} };
}

function sanitizeEntry(id: ByokProviderId, raw: unknown): ByokProviderEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const apiKey = typeof r.apiKey === 'string' ? r.apiKey.trim().slice(0, 512) : '';
  const model = typeof r.model === 'string' ? r.model.trim().slice(0, 128) : undefined;
  const baseUrl = typeof r.baseUrl === 'string' ? r.baseUrl.trim().slice(0, 256) : undefined;
  const meta = getByokProviderMeta(id);
  if (meta.keyOptional) {
    if (!baseUrl && !apiKey) return null;
  } else if (!apiKey) {
    return null;
  }
  const updatedAt = typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : 0;
  return {
    apiKey,
    ...(model ? { model } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    updatedAt,
  };
}

export function loadByokStore(): ByokStoreSnapshot {
  const mode = getByokStorageMode();
  const raw = readRawStore(mode);
  if (!raw) return emptyStore();
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return emptyStore();
    const providersRaw = (parsed.providers && typeof parsed.providers === 'object')
      ? (parsed.providers as Record<string, unknown>)
      : {};
    const providers: Partial<Record<ByokProviderId, ByokProviderEntry>> = {};
    for (const [key, val] of Object.entries(providersRaw)) {
      if (!VALID_PROVIDER_IDS.has(key)) continue;
      const pid = key as ByokProviderId;
      const entry = sanitizeEntry(pid, val);
      if (entry) providers[pid] = entry;
    }
    const preferredAiProvider = typeof parsed.preferredAiProvider === 'string'
      && BYOK_AI_PROVIDER_IDS.includes(parsed.preferredAiProvider as ByokAiProviderId)
      ? (parsed.preferredAiProvider as ByokAiProviderId)
      : undefined;
    const preferredNewsProvider = typeof parsed.preferredNewsProvider === 'string'
      && BYOK_NEWS_PROVIDER_IDS.includes(parsed.preferredNewsProvider as ByokNewsProviderId)
      ? (parsed.preferredNewsProvider as ByokNewsProviderId)
      : undefined;
    return {
      version: 1,
      ...(preferredAiProvider ? { preferredAiProvider } : {}),
      ...(preferredNewsProvider ? { preferredNewsProvider } : {}),
      providers,
    };
  } catch {
    return emptyStore();
  }
}

function notifyByokChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BYOK_CHANGED_EVENT));
  }
}

function persistStore(store: ByokStoreSnapshot, mode = getByokStorageMode()): void {
  writeRawStore(mode, JSON.stringify(store));
  notifyByokChanged();
}

export function setByokStorageMode(nextMode: ByokStorageMode): void {
  const current = loadByokStore();
  safeStorageSet(BYOK_MODE_KEY, nextMode);
  persistStore(current, nextMode);
}

export function getByokProviderConfig(id: ByokProviderId): ByokProviderEntry | null {
  return loadByokStore().providers[id] ?? null;
}

export function getByokApiKey(id: ByokProviderId): string | null {
  const entry = getByokProviderConfig(id);
  return entry?.apiKey || null;
}

export function isByokProviderConfigured(id: ByokProviderId): boolean {
  return getByokProviderConfig(id) !== null;
}

export function validateByokInput(
  id: ByokProviderId,
  input: { apiKey: string; model?: string; baseUrl?: string },
): { valid: boolean; error?: string } {
  const meta = getByokProviderMeta(id);
  const key = input.apiKey.trim();
  const baseUrl = input.baseUrl?.trim() ?? '';

  if (!meta.keyOptional && key.length < 4) {
    return { valid: false, error: 'Enter a valid API key (at least 4 characters).' };
  }
  if (meta.supportsBaseUrl) {
    const candidate = baseUrl || meta.defaultBaseUrl || '';
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { valid: false, error: 'Endpoint URL must start with http:// or https://.' };
      }
    } catch {
      return { valid: false, error: 'Enter a valid endpoint URL (e.g. http://localhost:11434).' };
    }
  }
  return { valid: true };
}

export function saveByokProviderConfig(
  id: ByokProviderId,
  input: { apiKey: string; model?: string; baseUrl?: string },
): ByokStoreSnapshot {
  const check = validateByokInput(id, input);
  if (!check.valid) throw new Error(check.error || 'Invalid provider configuration.');

  const meta = getByokProviderMeta(id);
  const store = loadByokStore();
  const apiKey = input.apiKey.trim();
  const model = (input.model?.trim() || meta.defaultModel || '').trim();
  const baseUrl = meta.supportsBaseUrl
    ? (input.baseUrl?.trim() || meta.defaultBaseUrl || '').replace(/\/+$/, '')
    : undefined;

  store.providers[id] = {
    apiKey,
    ...(model ? { model } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    updatedAt: Date.now(),
  };

  if (meta.category === 'ai' && !store.preferredAiProvider) {
    store.preferredAiProvider = id as ByokAiProviderId;
  }
  if (meta.category === 'news' && !store.preferredNewsProvider) {
    store.preferredNewsProvider = id as ByokNewsProviderId;
  }

  persistStore(store);
  return store;
}

export function removeByokProviderConfig(id: ByokProviderId): ByokStoreSnapshot {
  const store = loadByokStore();
  delete store.providers[id];
  if (store.preferredAiProvider === id) {
    store.preferredAiProvider = BYOK_AI_PROVIDER_IDS.find((pid) => Boolean(store.providers[pid]));
  }
  if (store.preferredNewsProvider === id) {
    store.preferredNewsProvider = BYOK_NEWS_PROVIDER_IDS.find((pid) => Boolean(store.providers[pid]));
  }
  persistStore(store);
  return store;
}

export function setPreferredByokAiProvider(id: ByokAiProviderId): void {
  const store = loadByokStore();
  store.preferredAiProvider = id;
  persistStore(store);
}

export function setPreferredByokNewsProvider(id: ByokNewsProviderId): void {
  const store = loadByokStore();
  store.preferredNewsProvider = id;
  persistStore(store);
}

export function clearAllByokKeys(): void {
  safeStorageRemove(BYOK_STORAGE_KEY);
  safeSessionStorageRemove(BYOK_STORAGE_KEY);
  notifyByokChanged();
}

export function getActiveByokAiProvider(): { id: ByokAiProviderId; entry: ByokProviderEntry; meta: ByokProviderMeta } | null {
  const store = loadByokStore();
  if (store.preferredAiProvider && store.providers[store.preferredAiProvider]) {
    const id = store.preferredAiProvider;
    return { id, entry: store.providers[id]!, meta: getByokProviderMeta(id) };
  }
  for (const id of BYOK_AI_PROVIDER_IDS) {
    const entry = store.providers[id];
    if (entry) return { id, entry, meta: getByokProviderMeta(id) };
  }
  return null;
}

export function getActiveByokNewsProvider(): { id: ByokNewsProviderId; entry: ByokProviderEntry; meta: ByokProviderMeta } | null {
  const store = loadByokStore();
  if (store.preferredNewsProvider && store.providers[store.preferredNewsProvider]) {
    const id = store.preferredNewsProvider;
    return { id, entry: store.providers[id]!, meta: getByokProviderMeta(id) };
  }
  for (const id of BYOK_NEWS_PROVIDER_IDS) {
    const entry = store.providers[id];
    if (entry) return { id, entry, meta: getByokProviderMeta(id) };
  }
  return null;
}

export function listConfiguredByokProviders(category?: ByokCategory): ByokProviderId[] {
  const store = loadByokStore();
  return BYOK_PROVIDERS
    .filter((p) => (!category || p.category === category) && Boolean(store.providers[p.id]))
    .map((p) => p.id);
}

export function maskByokKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••';
  return `${trimmed.slice(0, 4)}••••••${trimmed.slice(-4)}`;
}

export function onByokKeysChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = () => listener();
  const onStorage = (e: StorageEvent) => {
    if (e.key === BYOK_STORAGE_KEY || e.key === BYOK_MODE_KEY) listener();
  };
  window.addEventListener(BYOK_CHANGED_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(BYOK_CHANGED_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}
