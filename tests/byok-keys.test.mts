import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(k: string) { return map.has(k) ? map.get(k)! : null; },
    key(i: number) { return Array.from(map.keys())[i] ?? null; },
    removeItem(k: string) { map.delete(k); },
    setItem(k: string, v: string) { map.set(k, String(v)); },
  };
}

// Install clean mock browser storage before loading modules under test
const mockLocal = createMemoryStorage();
const mockSession = createMemoryStorage();
Object.defineProperty(globalThis, 'localStorage', { value: mockLocal, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: mockSession, configurable: true });

const {
  BYOK_STORAGE_KEY,
  clearAllByokKeys,
  getActiveByokAiProvider,
  getActiveByokNewsProvider,
  getByokApiKey,
  getByokStorageMode,
  loadByokStore,
  maskByokKey,
  removeByokProviderConfig,
  saveByokProviderConfig,
  setByokStorageMode,
  setPreferredByokAiProvider,
  validateByokInput,
} = await import('../src/services/byok-keys.ts');

const {
  CURATED_NUCLEAR_STARTER_PACK,
  exportCustomFeedsOpml,
  parseOpmlFeeds,
} = await import('../shared/opml-feeds.ts');

describe('BYOK local key vault (localStorage & sessionStorage)', () => {
  beforeEach(() => {
    mockLocal.clear();
    mockSession.clear();
  });

  it('saves, masks, retrieves, and removes user API keys in localStorage by default', () => {
    assert.equal(getByokStorageMode(), 'local');
    saveByokProviderConfig('openrouter', { apiKey: 'sk-or-v1-secret123456', model: 'google/gemini-2.5-flash' });

    assert.equal(getByokApiKey('openrouter'), 'sk-or-v1-secret123456');
    assert.equal(maskByokKey('sk-or-v1-secret123456'), 'sk-o••••••3456');
    assert.ok(mockLocal.getItem(BYOK_STORAGE_KEY), 'must write to localStorage');
    assert.equal(mockSession.getItem(BYOK_STORAGE_KEY), null);

    const activeAi = getActiveByokAiProvider();
    assert.ok(activeAi);
    assert.equal(activeAi.id, 'openrouter');
    assert.equal(activeAi.entry.model, 'google/gemini-2.5-flash');

    removeByokProviderConfig('openrouter');
    assert.equal(getByokApiKey('openrouter'), null);
    assert.equal(getActiveByokAiProvider(), null);
  });

  it('migrates keys seamlessly between localStorage and sessionStorage', () => {
    saveByokProviderConfig('gemini', { apiKey: 'AIzaSyTestKey1234' });
    saveByokProviderConfig('gnews', { apiKey: 'gnews-token-9876' });
    assert.equal(getActiveByokNewsProvider()?.id, 'gnews');

    setByokStorageMode('session');
    assert.equal(getByokStorageMode(), 'session');
    assert.equal(mockLocal.getItem(BYOK_STORAGE_KEY), null, 'localStorage copy must be wiped when switching to session mode');
    assert.ok(mockSession.getItem(BYOK_STORAGE_KEY), 'sessionStorage copy must hold the migrated vault');
    assert.equal(getByokApiKey('gemini'), 'AIzaSyTestKey1234');

    setPreferredByokAiProvider('gemini');
    clearAllByokKeys();
    assert.equal(loadByokStore().providers.gemini, undefined);
    assert.equal(mockSession.getItem(BYOK_STORAGE_KEY), null);
  });

  it('validates Ollama endpoint URLs while allowing blank API keys for local models', () => {
    assert.equal(validateByokInput('openai', { apiKey: '12' }).valid, false);
    assert.equal(validateByokInput('ollama', { apiKey: '', baseUrl: 'http://localhost:11434' }).valid, true);
    assert.equal(validateByokInput('ollama', { apiKey: '', baseUrl: 'ftp://invalid.local' }).valid, false);
  });
});

describe('Custom Feeds OPML import/export & starter pack', () => {
  it('round-trips custom panels through OPML 2.0 XML and drops unsafe/invalid URLs', () => {
    const xml = exportCustomFeedsOpml([
      {
        id: 'cw-feed-1',
        title: 'Nuclear Direct RSS',
        createdAt: 1,
        sources: CURATED_NUCLEAR_STARTER_PACK.slice(0, 3).map((s, i) => ({
          id: `s${i}`,
          name: s.name,
          url: s.url,
        })),
      },
    ]);
    assert.match(xml, /<opml version="2\.0">/);
    const parsed = parseOpmlFeeds(xml);
    assert.equal(parsed.length, 3);
    assert.equal(parsed[0]!.url, 'https://www.iaea.org/feeds/topnews');

    const withUnsafe = parseOpmlFeeds(`
      <opml version="2.0"><body>
        <outline text="Good" xmlUrl="https://www.iaea.org/feeds/topnews" />
        <outline text="Bad Local" xmlUrl="http://127.0.0.1/feed.xml" />
        <outline text="Bad JS" xmlUrl="javascript:alert(1)" />
      </body></opml>
    `);
    assert.equal(withUnsafe.length, 1);
    assert.equal(withUnsafe[0]!.name, 'Good');
  });
});
