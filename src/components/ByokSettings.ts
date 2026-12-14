/**
 * Settings → My Keys (Local): user-supplied API keys for AI models, news
 * search, and free federal data APIs (EIA, NASA FIRMS).
 *
 * Stored exclusively in the browser (`localStorage` or session-only
 * `sessionStorage`) via `src/services/byok-keys.ts`.
 */
import '@/styles/byok-settings.css';
import { h, replaceChildren } from '@/utils/dom-utils';
import {
  BYOK_AI_PROVIDER_IDS,
  BYOK_NEWS_PROVIDER_IDS,
  BYOK_PROVIDERS,
  clearAllByokKeys,
  getByokProviderMeta,
  getByokStorageMode,
  loadByokStore,
  maskByokKey,
  onByokKeysChanged,
  removeByokProviderConfig,
  saveByokProviderConfig,
  setByokStorageMode,
  setPreferredByokAiProvider,
  setPreferredByokNewsProvider,
  type ByokAiProviderId,
  type ByokCategory,
  type ByokNewsProviderId,
  type ByokProviderMeta,
} from '@/services/byok-keys';
import { testByokProvider } from '@/services/byok-providers';

export interface ByokSettingsResult {
  html: string;
  attach: (container: HTMLElement) => () => void;
}

const CATEGORY_META: Array<{ id: ByokCategory; title: string; subtitle: string }> = [
  {
    id: 'ai',
    title: 'AI Providers',
    subtitle: 'Unlocks AI Fleet Morning Brief, 1-click NRC Event Explainers, Headline Summaries & Sim SRO Debrief',
  },
  {
    id: 'news',
    title: 'News & Research Search',
    subtitle: 'Unlocks on-demand facility news search inside any of the 169 US nuclear site cards',
  },
  {
    id: 'data',
    title: 'Free Federal Telemetry Keys',
    subtitle: 'Unlocks live EIA-930 nuclear generation & NASA FIRMS wildfire EPZ alerts on standalone deployments',
  },
];

export function renderByokSettings(): ByokSettingsResult {
  return {
    html: '<div class="byok-settings" data-byok-root></div>',
    attach(container) {
      const root = container.querySelector<HTMLElement>('[data-byok-root]') ?? container;
      const statusMap = new Map<string, { text: string; tone: 'info' | 'ok' | 'error' }>();

      const render = () => {
        const store = loadByokStore();
        const mode = getByokStorageMode();
        const configuredAi = BYOK_AI_PROVIDER_IDS.filter((id) => Boolean(store.providers[id]));
        const configuredNews = BYOK_NEWS_PROVIDER_IDS.filter((id) => Boolean(store.providers[id]));
        const totalConfigured = Object.keys(store.providers).length;

        const localBtn = h('button', {
          type: 'button',
          className: `byok-mode-btn${mode === 'local' ? ' active' : ''}`,
          'aria-pressed': String(mode === 'local'),
          onClick: () => setByokStorageMode('local'),
        }, 'Remember in browser (localStorage)');

        const sessionBtn = h('button', {
          type: 'button',
          className: `byok-mode-btn${mode === 'session' ? ' active' : ''}`,
          'aria-pressed': String(mode === 'session'),
          onClick: () => setByokStorageMode('session'),
        }, 'Session only (clears on close)');

        const clearAllBtn = h('button', {
          type: 'button',
          className: 'byok-btn byok-btn-danger',
          disabled: totalConfigured === 0,
          onClick: () => {
            if (!window.confirm('Clear all locally stored API keys from this browser?')) return;
            statusMap.clear();
            clearAllByokKeys();
          },
        }, `Clear all (${totalConfigured})`);

        const banner = h('section', { className: 'byok-banner' },
          h('h2', {},
            'Bring Your Own API Keys',
            h('span', { className: 'byok-local-badge' }, mode === 'session' ? 'Session Storage Only' : 'Browser Local Storage'),
          ),
          h('p', {},
            'Optionally add your own keys for AI models, news search, or free federal data APIs (EIA, NASA FIRMS). Keys live strictly in your browser storage, are excluded from settings exports, and direct-CORS providers never pass through our servers.',
          ),
          h('div', { className: 'byok-controls-bar' },
            h('div', { className: 'byok-storage-group' },
              h('span', {}, 'Storage:'),
              localBtn,
              sessionBtn,
            ),
            clearAllBtn,
          ),
        );

        const sections: HTMLElement[] = [banner];

        for (const cat of CATEGORY_META) {
          const providers = BYOK_PROVIDERS.filter((p) => p.category === cat.id);
          const headerExtras: HTMLElement[] = [];

          if (cat.id === 'ai' && configuredAi.length > 1) {
            const select = h('select', {
              className: 'byok-preferred-select',
              'aria-label': 'Active AI provider',
              onChange: (e: Event) => {
                const val = (e.target as HTMLSelectElement).value as ByokAiProviderId;
                setPreferredByokAiProvider(val);
              },
            }, ...configuredAi.map((id) =>
              h('option', {
                value: id,
                selected: (store.preferredAiProvider ?? configuredAi[0]) === id,
              }, getByokProviderMeta(id).name),
            ));
            headerExtras.push(h('div', { className: 'byok-preferred-row' }, h('span', {}, 'Active AI:'), select));
          }

          if (cat.id === 'news' && configuredNews.length > 1) {
            const select = h('select', {
              className: 'byok-preferred-select',
              'aria-label': 'Active News provider',
              onChange: (e: Event) => {
                const val = (e.target as HTMLSelectElement).value as ByokNewsProviderId;
                setPreferredByokNewsProvider(val);
              },
            }, ...configuredNews.map((id) =>
              h('option', {
                value: id,
                selected: (store.preferredNewsProvider ?? configuredNews[0]) === id,
              }, getByokProviderMeta(id).name),
            ));
            headerExtras.push(h('div', { className: 'byok-preferred-row' }, h('span', {}, 'Active News:'), select));
          }

          sections.push(
            h('div', { className: 'byok-section-head' },
              h('div', {},
                h('h3', {}, cat.title),
                h('span', {}, cat.subtitle),
              ),
              ...headerExtras,
            ),
          );

          const grid = h('div', { className: 'byok-grid' },
            ...providers.map((meta) => buildProviderCard(meta, store.providers[meta.id])),
          );
          sections.push(grid);
        }

        replaceChildren(root, ...sections);
      };

      const buildProviderCard = (
        meta: ByokProviderMeta,
        entry: ReturnType<typeof loadByokStore>['providers'][ByokProviderMeta['id']],
      ): HTMLElement => {
        const isConfigured = Boolean(entry);
        const savedStatus = statusMap.get(meta.id);

        const keyInput = h('input', {
          type: 'password',
          className: 'byok-input',
          placeholder: isConfigured && entry?.apiKey
            ? `Saved (${maskByokKey(entry.apiKey)}) — paste to replace`
            : meta.keyPlaceholder,
          autocomplete: 'off',
          spellcheck: 'false',
          'aria-label': `${meta.name} API key`,
        }) as HTMLInputElement;

        const baseUrlInput = meta.supportsBaseUrl
          ? (h('input', {
              type: 'url',
              className: 'byok-input',
              value: entry?.baseUrl || meta.defaultBaseUrl || '',
              placeholder: meta.defaultBaseUrl || 'http://localhost:11434',
              autocomplete: 'off',
              spellcheck: 'false',
              'aria-label': `${meta.name} endpoint URL`,
            }) as HTMLInputElement)
          : null;

        const modelListId = meta.supportsModel && meta.suggestedModels?.length
          ? `byok-models-${meta.id}`
          : undefined;
        const modelInput = meta.supportsModel
          ? (h('input', {
              type: 'text',
              className: 'byok-input',
              value: entry?.model || meta.defaultModel || '',
              placeholder: meta.defaultModel || 'model name',
              list: modelListId,
              autocomplete: 'off',
              spellcheck: 'false',
              'aria-label': `${meta.name} model`,
            }) as HTMLInputElement)
          : null;

        const datalist = modelListId && meta.suggestedModels
          ? h('datalist', { id: modelListId }, ...meta.suggestedModels.map((m) => h('option', { value: m })))
          : null;

        const statusEl = h('div', {
          className: 'byok-card-status',
          role: 'status',
          'aria-live': 'polite',
          ...(savedStatus ? { 'data-tone': savedStatus.tone } : {}),
        }, savedStatus?.text ?? '');

        const setCardStatus = (text: string, tone: 'info' | 'ok' | 'error') => {
          statusMap.set(meta.id, { text, tone });
          statusEl.textContent = text;
          statusEl.dataset.tone = tone;
        };

        const resolveEffectiveInput = () => ({
          apiKey: keyInput.value.trim() || entry?.apiKey || '',
          model: modelInput?.value.trim() || entry?.model || meta.defaultModel,
          baseUrl: baseUrlInput?.value.trim() || entry?.baseUrl || meta.defaultBaseUrl,
        });

        const saveBtn = h('button', {
          type: 'button',
          className: 'byok-btn byok-btn-primary',
          onClick: () => {
            try {
              const eff = resolveEffectiveInput();
              saveByokProviderConfig(meta.id, eff);
              setCardStatus('Saved locally in this browser.', 'ok');
            } catch (err) {
              setCardStatus(err instanceof Error ? err.message : 'Invalid configuration.', 'error');
            }
          },
        }, isConfigured ? 'Update' : 'Save');

        const testBtn = h('button', {
          type: 'button',
          className: 'byok-btn',
          onClick: async () => {
            testBtn.disabled = true;
            setCardStatus('Testing connection…', 'info');
            try {
              const eff = resolveEffectiveInput();
              const res = await testByokProvider(meta.id, eff);
              setCardStatus(res.message, res.ok ? 'ok' : 'error');
            } finally {
              testBtn.disabled = false;
            }
          },
        }, 'Test') as HTMLButtonElement;

        const removeBtn = isConfigured
          ? h('button', {
              type: 'button',
              className: 'byok-btn byok-btn-danger',
              onClick: () => {
                statusMap.delete(meta.id);
                removeByokProviderConfig(meta.id);
              },
            }, 'Remove')
          : null;

        const signupLink = h('a', {
          className: 'byok-link',
          href: meta.signupUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
        }, `${meta.signupLabel} ↗`);

        const fields: HTMLElement[] = [];
        if (baseUrlInput) {
          fields.push(
            h('label', { className: 'byok-field' },
              h('span', { className: 'byok-field-label' }, 'Endpoint URL'),
              baseUrlInput,
            ),
          );
        }
        fields.push(
          h('label', { className: 'byok-field' },
            h('span', { className: 'byok-field-label' },
              meta.keyOptional ? 'API Key (Optional)' : 'API Key',
              h('span', { className: 'byok-pill-direct' }, meta.directBrowser ? 'Direct browser call' : 'Stateless proxy'),
            ),
            keyInput,
          ),
        );
        if (modelInput) {
          fields.push(
            h('label', { className: 'byok-field' },
              h('span', { className: 'byok-field-label' }, 'Model'),
              modelInput,
              ...(datalist ? [datalist] : []),
            ),
          );
        }

        return h('article', { className: `byok-card${isConfigured ? ' configured' : ''}`, dataset: { provider: meta.id } },
          h('div', { className: 'byok-card-head' },
            h('span', { className: 'byok-card-title' }, meta.name),
            h('span', { className: `byok-pill${isConfigured ? ' byok-pill-ok' : ''}` }, isConfigured ? 'Ready' : 'Optional'),
          ),
          h('p', { className: 'byok-card-desc' }, meta.description),
          h('p', { className: 'byok-card-unlocks' }, `Unlocks: ${meta.unlocks}`),
          ...fields,
          h('div', { className: 'byok-card-actions' },
            saveBtn,
            testBtn,
            ...(removeBtn ? [removeBtn] : []),
            signupLink,
          ),
          statusEl,
        );
      };

      render();
      const unsub = onByokKeysChanged(render);
      return () => {
        unsub();
      };
    },
  };
}
