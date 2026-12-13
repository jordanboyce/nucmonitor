import { describe, it, before, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

import type { MapLayers, PanelConfig } from '../src/types/index.ts';
import {
  ALL_PANELS,
  DEFAULT_MAP_LAYERS,
  VARIANT_DEFAULTS,
  getEffectivePanelConfig,
  FREE_MAX_PANELS,
  countFreePanelCapUsage,
  restoreProGatedPanels,
} from '../src/config/panels.ts';
import {
  LAYER_REGISTRY,
  getAllowedLayerKeys,
  type MapVariant,
} from '../src/config/map-layer-definitions.ts';
import {
  MISSION_PRESET_DISMISSED_KEY,
  MISSION_PRESET_STORAGE_KEY,
  MISSION_PRESETS,
  applyMissionPresetToState,
  clearMissionPreset,
  dismissMissionPresetPrompt,
  filterMissionLayersForRenderer,
  getMissionPreset,
  getMissionPresetsForVariant,
  isMissionPresetAvailableForVariant,
  isMissionPresetPromptDismissed,
  loadStoredMissionPreset,
  onMissionPresetChange,
  resetMissionPresetState,
  saveMissionPreset,
  type MissionPreset,
  type MissionPresetId,
} from '../src/services/mission-presets.ts';
import { MARKET_WATCHLIST_STORAGE_KEY } from '../src/services/market-watchlist.ts';

class MemoryStorage {
  private store = new Map<string, string>();
  throwOnGet = false;
  throwOnSet = false;
  throwOnRemove = false;

  getItem(key: string): string | null {
    if (this.throwOnGet) throw new Error('blocked');
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    if (this.throwOnSet) throw new Error('blocked');
    this.store.set(key, String(value));
  }

  removeItem(key: string): void {
    if (this.throwOnRemove) throw new Error('blocked');
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

const VARIANTS: MapVariant[] = ['nuclear'];

let originalLocalStorage: PropertyDescriptor | undefined;
let originalWindow: PropertyDescriptor | undefined;
let originalDocument: PropertyDescriptor | undefined;
let originalHistory: PropertyDescriptor | undefined;
let originalRequestAnimationFrame: PropertyDescriptor | undefined;
let originalCancelAnimationFrame: PropertyDescriptor | undefined;

type EventHandlerManagerCtor = new (ctx: unknown, callbacks: unknown) => {
  destroy(): void;
  syncUrlState(): void;
};

let EventHandlerManager: EventHandlerManagerCtor;
let cleanupEventHandlerBundle: (() => void) | null = null;

// The shell harness bundle below is built with VITE_VARIANT=nuclear (the only
// dashboard), and this file's direct imports resolve SITE_VARIANT to 'nuclear'
// too. The bundle still exports its own defaults so the before() hook can prove
// both module graphs agree on the layer set the manager resets to.
let BUNDLE_DEFAULT_MAP_LAYERS: MapLayers;
const NUCLEAR_DEFAULT_MAP_LAYERS: MapLayers = DEFAULT_MAP_LAYERS;

function defaultLayersFor(_variant: string): MapLayers {
  return NUCLEAR_DEFAULT_MAP_LAYERS;
}

function defineLocalStorage(value: unknown): void {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value,
  });
}

class MiniElement extends EventTarget {
  id = '';
  className = '';
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  textContent = '';
  children: MiniElement[] = [];
  parentElement: MiniElement | null = null;
  classList = {
    add: (...classes: string[]) => {
      const current = new Set(this.className.split(/\s+/).filter(Boolean));
      classes.forEach((name) => current.add(name));
      this.className = Array.from(current).join(' ');
    },
    remove: (...classes: string[]) => {
      const remove = new Set(classes);
      this.className = this.className
        .split(/\s+/)
        .filter((name) => name && !remove.has(name))
        .join(' ');
    },
    contains: (name: string) => this.className.split(/\s+/).includes(name),
    toggle: (name: string, force?: boolean) => {
      const has = this.classList.contains(name);
      const shouldAdd = force ?? !has;
      if (shouldAdd) this.classList.add(name);
      else this.classList.remove(name);
      return shouldAdd;
    },
  };
  private attributes = new Map<string, string>();
  private _innerHTML = '';

  constructor(
    readonly tagName: string,
    private readonly owner: MiniDocument,
  ) {
    super();
  }

  set innerHTML(value: string) {
    this._innerHTML = String(value);
    this.owner.unregisterDescendants(this);
    this.children = [];

    const buttonId = this._innerHTML.match(/id="([^"]+)"/)?.[1];
    if (buttonId) {
      const button = this.owner.createElement('button') as MiniElement;
      button.id = buttonId;
      button.className = this._innerHTML.match(/class="([^"]+)"/)?.[1] ?? '';
      button.textContent = this._innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      this.appendChild(button);
    }
  }

  get innerHTML(): string {
    return this._innerHTML;
  }

  appendChild(child: MiniElement): MiniElement {
    child.parentElement = this;
    this.children.push(child);
    this.owner.register(child);
    return child;
  }

  remove(): void {
    this.parentElement?.removeChild(this);
  }

  removeChild(child: MiniElement): MiniElement {
    this.children = this.children.filter((candidate) => candidate !== child);
    this.owner.unregister(child);
    child.parentElement = null;
    return child;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
    if (name === 'id') {
      if (this.id) this.owner.unregisterId(this.id);
      this.id = String(value);
      this.owner.register(this);
      return;
    }
    if (name === 'class') {
      this.className = String(value);
      return;
    }
    if (name.startsWith('data-')) {
      const key = name
        .slice(5)
        .replace(/-([a-z])/g, (_match, char: string) => char.toUpperCase());
      this.dataset[key] = String(value);
    }
  }

  getAttribute(name: string): string | null {
    if (name === 'id') return this.id || null;
    if (name === 'class') return this.className || null;
    return this.attributes.get(name) ?? null;
  }

  querySelector(selector: string): MiniElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): MiniElement[] {
    const matches: MiniElement[] = [];
    const visit = (node: MiniElement) => {
      for (const child of node.children) {
        if (matchesSelector(child, selector)) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    return matches;
  }

  focus(): void {
    this.owner.activeElement = this;
  }

  getBoundingClientRect(): { left: number; bottom: number } {
    return { left: 24, bottom: 48 };
  }

  get offsetHeight(): number {
    return 240;
  }
}

class MiniDocument extends EventTarget {
  body: MiniElement;
  activeElement: MiniElement | null = null;
  hidden = false;
  private byId = new Map<string, MiniElement>();

  constructor() {
    super();
    this.body = new MiniElement('body', this);
  }

  createElement(tagName: string): MiniElement {
    return new MiniElement(tagName.toUpperCase(), this);
  }

  getElementById(id: string): MiniElement | null {
    return this.byId.get(id) ?? null;
  }

  querySelector(selector: string): MiniElement | null {
    if (matchesSelector(this.body, selector)) return this.body;
    return this.body.querySelector(selector);
  }

  register(el: MiniElement): void {
    if (el.id) this.byId.set(el.id, el);
    el.children.forEach((child) => this.register(child));
  }

  unregister(el: MiniElement): void {
    if (el.id && this.byId.get(el.id) === el) this.byId.delete(el.id);
    el.children.forEach((child) => this.unregister(child));
  }

  unregisterId(id: string): void {
    this.byId.delete(id);
  }

  unregisterDescendants(el: MiniElement): void {
    el.children.forEach((child) => this.unregister(child));
  }
}

function matchesSelector(el: MiniElement, selector: string): boolean {
  if (selector.startsWith('#')) return el.id === selector.slice(1);
  if (selector.startsWith('.')) return el.className.split(/\s+/).includes(selector.slice(1));
  if (selector.startsWith('[') && selector.endsWith(']')) {
    const attr = selector.slice(1, -1);
    if (attr.startsWith('data-')) {
      const key = attr
        .slice(5)
        .replace(/-([a-z])/g, (_match, char: string) => char.toUpperCase());
      return Object.hasOwn(el.dataset, key);
    }
  }
  return el.tagName.toLowerCase() === selector.toLowerCase();
}

function defineBrowserGlobals(): MiniDocument {
  const document = new MiniDocument();
  const windowTarget = new EventTarget() as EventTarget & {
    document: MiniDocument;
    location: { origin: string; pathname: string; search: string; href: string; hostname: string };
    innerWidth: number;
    innerHeight: number;
    setTimeout: typeof setTimeout;
    clearTimeout: typeof clearTimeout;
    requestAnimationFrame: (cb: FrameRequestCallback) => number;
  };
  windowTarget.document = document;
  windowTarget.location = {
    origin: 'https://worldmonitor.test',
    pathname: '/',
    search: '',
    href: 'https://worldmonitor.test/',
    hostname: 'worldmonitor.test',
  };
  windowTarget.innerWidth = 1440;
  windowTarget.innerHeight = 900;
  windowTarget.setTimeout = setTimeout;
  windowTarget.clearTimeout = clearTimeout;
  windowTarget.requestAnimationFrame = (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  };

  Object.defineProperty(globalThis, 'window', { configurable: true, value: windowTarget });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  Object.defineProperty(globalThis, 'history', {
    configurable: true,
    value: {
      latestUrl: '',
      replaceState(_state: unknown, _unused: string, url?: string | URL | null) {
        this.latestUrl = url == null ? '' : String(url);
      },
    },
  });
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    value: windowTarget.requestAnimationFrame,
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    value: () => undefined,
  });
  return document;
}

async function loadEventHandlerBundle(): Promise<{
  EventHandlerManager: EventHandlerManagerCtor;
  DEFAULT_MAP_LAYERS: MapLayers;
}> {
  const tempDir = mkdtempSync(join(tmpdir(), 'mission-handler-test-'));
  const outfile = join(tempDir, 'event-handlers.mjs');
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  // The URL-sync predicate is pure and lives beside its type, so the stub
  // re-exports the real one rather than carrying a copy that could drift.
  const urlStateModule = JSON.stringify(fileURLToPath(new URL('../src/utils/urlState.ts', import.meta.url)));
  const stubs = new Map<string, string>([
    ['@/utils', `
      export { urlHasAsyncFlyTo, withUrlFragment } from ${urlStateModule};
      export function buildMapUrl(baseUrl, state) {
        const url = new URL(baseUrl);
        if (state.center) {
          url.searchParams.set('lat', state.center.lat.toFixed(4));
          url.searchParams.set('lon', state.center.lon.toFixed(4));
        }
        url.searchParams.set('zoom', state.zoom.toFixed(2));
        url.searchParams.set('view', state.view);
        url.searchParams.set('timeRange', state.timeRange);
        const layers = Object.keys(state.layers).filter((key) => state.layers[key]);
        url.searchParams.set('layers', layers.length ? layers.join(',') : 'none');
        if (state.chokepoint) url.searchParams.set('chokepoint', state.chokepoint);
        return url.toString();
      }
      export function debounce(fn, delay) {
        let timer = null;
        const wrapped = () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(fn, delay);
        };
        wrapped.cancel = () => {
          if (timer) clearTimeout(timer);
          timer = null;
        };
        return wrapped;
      }
      export function saveToStorage(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
      }
      export function loadFromStorage(key, fallback) {
        try {
          const raw = localStorage.getItem(key);
          return raw == null ? fallback : JSON.parse(raw);
        } catch {
          return fallback;
        }
      }
      export function rssProxyUrl(url) { return url; }
      export function getCSSColor(_name, fallback) { return fallback || '#000000'; }
      export class ExportPanel {}
      export function getCurrentTheme() { return 'dark'; }
      export function setTheme() {}
      export function showToast(message) {
        globalThis.__missionToastMessages = globalThis.__missionToastMessages || [];
        globalThis.__missionToastMessages.push(message);
      }
    `],
    ['@/utils/after-paint', `
      export function scheduleAfterFirstPaint(task) {
        globalThis.__missionAfterPaintTasks = globalThis.__missionAfterPaintTasks || [];
        globalThis.__missionAfterPaintTasks.push(task);
      }
    `],
    ['@/utils/dom-utils', `
      export function h(tagName, props, ...children) {
        const el = document.createElement(tagName);
        if (props && typeof props === 'object') {
          for (const [key, value] of Object.entries(props)) {
            if (key === 'className') el.className = String(value);
            else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
            else if (value !== false && value != null) el.setAttribute(key, String(value));
          }
        }
        for (const child of children.flat()) {
          if (child == null) continue;
          if (typeof child === 'string') {
            const text = document.createElement('span');
            text.textContent = child;
            el.appendChild(text);
          } else {
            el.appendChild(child);
          }
        }
        return el;
      }
      export function replaceChildren(el, ...children) {
        el.innerHTML = '';
        for (const child of children.flat()) {
          if (child == null) continue;
          if (typeof child === 'string') {
            const text = document.createElement('span');
            text.textContent = child;
            el.appendChild(text);
          } else {
            el.appendChild(child);
          }
        }
      }
      export function trustedHtml(html) { return String(html); }
      export function setTrustedHtml(el, html) { el.innerHTML = String(html); }
    `],
    ['@/utils/sanitize', 'export function escapeHtml(value) { return String(value); } export function safeHtmlToString(value) { return String(value); }'],
    ['@/services/agent-analytics-privacy', `
      const push = (name, args) => {
        globalThis.__missionAnalytics = globalThis.__missionAnalytics || [];
        globalThis.__missionAnalytics.push({ name, args });
      };
      export function suppressNextAgentPanelView(...args) { push('suppressNextAgentPanelView', args); }
      export function isAgentPanelViewSuppressed() { return false; }
      export function isAgentAnalyticsSuppressed() { return false; }
    `],
    ['@/services/analytics', `
      const push = (name, args) => {
        globalThis.__missionAnalytics = globalThis.__missionAnalytics || [];
        globalThis.__missionAnalytics.push({ name, args });
      };
      export function track(...args) { push('track', args); }
      export function trackPanelView(...args) { push('trackPanelView', args); }
      export function trackMissionPickerShown(...args) { push('trackMissionPickerShown', args); }
      export function trackMissionSelected(...args) { push('trackMissionSelected', args); }
      export function trackVariantSwitch(...args) { push('trackVariantSwitch', args); }
      export function trackThemeChanged(...args) { push('trackThemeChanged', args); }
      export function trackMapViewChange(...args) { push('trackMapViewChange', args); }
      export function trackMapLayerToggle(...args) { push('trackMapLayerToggle', args); }
      export function trackPanelToggled(...args) { push('trackPanelToggled', args); }
      export function trackDownloadClicked(...args) { push('trackDownloadClicked', args); }
      export function trackGateHit(...args) { push('trackGateHit', args); }
      export function trackLayoutCustomized(...args) { push('trackLayoutCustomized', args); }
    `],
    ['@/services', `
      export async function saveSnapshot() {}
      export function isAisConfigured() {
        return globalThis.__missionAisConfigured !== false;
      }
      export function initAisStream() {
        globalThis.__missionAis = globalThis.__missionAis || [];
        globalThis.__missionAis.push('init');
      }
      export function disconnectAisStream() {
        globalThis.__missionAis = globalThis.__missionAis || [];
        globalThis.__missionAis.push('disconnect');
      }
    `],
    ['@/services/data-freshness', `
      export const dataFreshness = {
        setEnabled(source, enabled) {
          globalThis.__missionFreshness = globalThis.__missionFreshness || [];
          globalThis.__missionFreshness.push([source, enabled]);
        },
      };
    `],
    ['@/services/i18n', 'export function t(key) { return key; }'],
    ['@/services/widget-store', 'export function deleteWidget(){} export function getWidget(){ return null; } export function saveWidget(){} export function isProUser(){ return globalThis.__missionIsProUser === true; } export function isProTierResolved(){ return globalThis.__missionIsProTierResolved === true; }'],
    ['@/services/panel-gating', 'export const PanelGateReason = { NONE: "none", ANONYMOUS: "anonymous", FREE_TIER: "free_tier", PAYMENT_ON_HOLD: "payment_on_hold", RENEWAL_PENDING: "renewal_pending", RENEWAL_FAILED: "renewal_failed", LAPSED: "lapsed" }; export function hasPremiumAccess(){ return globalThis.__missionHasPremium === true; } export function resolveGateAction(){ return () => {}; }'],
    ['@/services/mcp-store', 'export function deleteMcpPanel(){} export function getMcpPanel(){ return null; } export function saveMcpPanel(){}'],
    ['@/services/runtime', 'export function isDesktopRuntime(){ return false; } export function toApiUrl(p){ return p; }'],
    ['@/services/tauri-bridge', 'export async function invokeTauri(){ return null; }'],
    ['@/services/gps-interference', 'export function getCachedGpsInterference(){ return null; }'],
    ['@/services/ml-worker', 'export const mlWorker = {};'],
    ['@/services/auth-state', 'export function getAuthState(){ return { user: { role: "pro" } }; } export function subscribeAuthState(){ return () => {}; }'],
    ['@/services/tv-mode', 'export class TvModeController { constructor(){} toggle(){} updatePanelKeys(){} get active(){ return false; } }'],
    ['@/components', `
      export class PlaybackControl { onSnapshot(){} getElement(){ return document.createElement('div'); } }
      export class StatusPanel {}
      export class PizzIntIndicator {}
      export class LlmStatusIndicator {}
      export class PredictionPanel { renderPredictions(){} }
    `],
    ['@/components/PlaybackControl', 'export class PlaybackControl { onSnapshot(){} getElement(){ return document.createElement("div"); } }'],
    ['@/components/StatusPanel', 'export class StatusPanel {}'],
    ['@/components/PizzIntIndicator', 'export class PizzIntIndicator { getElement(){ return document.createElement("div"); } update(){} }'],
    ['@/components/LlmStatusIndicator', 'export class LlmStatusIndicator { getElement(){ return document.createElement("div"); } update(){} }'],
    ['@/components/CustomWidgetPanel', 'export class CustomWidgetPanel { constructor(spec){ this.spec = spec; } getElement(){ return document.createElement("div"); } }'],
    ['@/components/WidgetChatModal', 'export function openWidgetChatModal(){}'],
    ['@/components/McpDataPanel', 'export class McpDataPanel { constructor(spec){ this.spec = spec; } getElement(){ return document.createElement("div"); } }'],
    ['@/components/McpConnectModal', 'export function openMcpConnectModal(){}'],
    ['@/components/DownloadBanner', 'export function detectPlatform(){ return "web"; } export const allButtons = []; export function buttonsForPlatform(){ return []; }'],
    ['@/components/UnifiedSettings', 'export class UnifiedSettings { refreshPanelToggles(){} open(){} }'],
    ['@/components/AuthLauncher', 'export class AuthLauncher { open(){} close(){} destroy(){} }'],
    ['@/components/AuthHeaderWidget', 'export class AuthHeaderWidget { constructor(){} getElement(){ return document.createElement("div"); } }'],
  ]);
  const plugin = {
    name: 'mission-event-handler-stubs',
    setup(buildApi: import('esbuild').PluginBuild) {
      buildApi.onResolve({ filter: /.*/ }, (args) => {
        const target = stubs.get(args.path);
        return target ? { path: args.path, namespace: 'mission-stub' } : null;
      });
      buildApi.onLoad({ filter: /.*/, namespace: 'mission-stub' }, (args) => ({
        contents: stubs.get(args.path) ?? '',
        loader: 'js' as const,
        // A stub may re-export a real source file; without a resolve
        // directory esbuild refuses to look on disk even for absolute paths.
        resolveDir: fileURLToPath(new URL('..', import.meta.url)),
      }));
      buildApi.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'css' as const }));
    },
  };

  const result = await build({
    stdin: {
      contents: [
        "export { EventHandlerManager } from './src/app/event-handlers.ts';",
        "export { DEFAULT_MAP_LAYERS } from './src/config/panels.ts';",
      ].join('\n'),
      resolveDir: repoRoot,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    write: false,
    plugins: [plugin],
    define: {
      'import.meta.env.VITE_VARIANT': '"nuclear"',
      'import.meta.env.DEV': 'false',
    },
  });
  writeFileSync(outfile, result.outputFiles[0].text, 'utf8');
  cleanupEventHandlerBundle = () => rmSync(tempDir, { recursive: true, force: true });
  const mod = await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
  return {
    EventHandlerManager: mod.EventHandlerManager as EventHandlerManagerCtor,
    DEFAULT_MAP_LAYERS: mod.DEFAULT_MAP_LAYERS as MapLayers,
  };
}

function makePanelSettings(variant: string): Record<string, PanelConfig> {
  const settings: Record<string, PanelConfig> = {};
  for (const key of Object.keys(ALL_PANELS)) {
    settings[key] = {
      ...getEffectivePanelConfig(key, variant),
      enabled: false,
    };
  }
  settings['runtime-config'] = { name: 'Desktop Configuration', enabled: true, priority: 2 };
  settings['cw-market-note'] = { name: 'Market Note', enabled: true, priority: 3 };
  settings['mcp-risk-feed'] = { name: 'Risk Feed', enabled: false, priority: 3 };
  return settings;
}

function enabledPanelKeys(settings: Record<string, PanelConfig>): string[] {
  return Object.entries(settings)
    .filter(([, config]) => config.enabled)
    .map(([key]) => key)
    .sort();
}

function enabledWorkspacePanelKeys(settings: Record<string, PanelConfig>): string[] {
  return enabledPanelKeys(settings).filter(
    (key) => key !== 'map' && key !== 'runtime-config' && !key.startsWith('cw-') && !key.startsWith('mcp-'),
  );
}

function defaultWorkspacePanelKeys(variant: string): string[] {
  const reset = resetMissionPresetState(makePanelSettings(variant), defaultLayersFor(variant), variant);
  return enabledWorkspacePanelKeys(reset.panelSettings);
}

before(async () => {
  const bundle = await loadEventHandlerBundle();
  EventHandlerManager = bundle.EventHandlerManager;
  BUNDLE_DEFAULT_MAP_LAYERS = bundle.DEFAULT_MAP_LAYERS;
  assert.deepEqual(BUNDLE_DEFAULT_MAP_LAYERS, NUCLEAR_DEFAULT_MAP_LAYERS, 'the harness bundle must carry nuclear defaults');
  assert.equal(NUCLEAR_DEFAULT_MAP_LAYERS.usNuclearFacilities, true, 'direct imports must carry nuclear-variant defaults');
});

after(() => {
  cleanupEventHandlerBundle?.();
});

function resetMissionGlobals(): void {
  delete (globalThis as { __missionAnalytics?: unknown }).__missionAnalytics;
  delete (globalThis as { __missionAis?: unknown }).__missionAis;
  delete (globalThis as { __missionAisConfigured?: unknown }).__missionAisConfigured;
  delete (globalThis as { __missionFreshness?: unknown }).__missionFreshness;
  delete (globalThis as { __missionToastMessages?: unknown }).__missionToastMessages;
  delete (globalThis as { __missionAfterPaintTasks?: unknown }).__missionAfterPaintTasks;
  delete (globalThis as { __missionIsProUser?: unknown }).__missionIsProUser;
  delete (globalThis as { __missionIsProTierResolved?: unknown }).__missionIsProTierResolved;
  delete (globalThis as { __missionHasPremium?: unknown }).__missionHasPremium;
}

function setMissionAccess(options: { premium?: boolean; tierResolved?: boolean } = {}): void {
  const access = globalThis as {
    __missionIsProUser?: boolean;
    __missionIsProTierResolved?: boolean;
    __missionHasPremium?: boolean;
  };
  access.__missionIsProUser = options.premium ?? true;
  access.__missionIsProTierResolved = options.tierResolved ?? true;
  access.__missionHasPremium = options.premium ?? true;
}

beforeEach(() => {
  originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  originalHistory = Object.getOwnPropertyDescriptor(globalThis, 'history');
  originalRequestAnimationFrame = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  originalCancelAnimationFrame = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame');
  defineLocalStorage(new MemoryStorage());
  defineBrowserGlobals();
  resetMissionGlobals();
  setMissionAccess();
});

afterEach(() => {
  if (originalLocalStorage) {
    Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
  } else {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else delete (globalThis as { window?: unknown }).window;
  if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
  else delete (globalThis as { document?: unknown }).document;
  if (originalHistory) Object.defineProperty(globalThis, 'history', originalHistory);
  else delete (globalThis as { history?: unknown }).history;
  if (originalRequestAnimationFrame) Object.defineProperty(globalThis, 'requestAnimationFrame', originalRequestAnimationFrame);
  else delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
  if (originalCancelAnimationFrame) Object.defineProperty(globalThis, 'cancelAnimationFrame', originalCancelAnimationFrame);
  else delete (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
  resetMissionGlobals();
});

describe('mission preset definitions', () => {
  it('defines the NucMonitor mission presets with stable ids', () => {
    assert.deepEqual(
      MISSION_PRESETS.map((preset) => preset.id),
      ['nuclear-hub', 'nrc-operations', 'nrc-licensing', 'nrc-inspector'],
    );
  });

  it('uses approachable first-run labels', () => {
    assert.equal(getMissionPreset('nuclear-hub')?.label, 'Nuclear Facilities');
    assert.equal(getMissionPreset('nuclear-hub')?.shortLabel, 'Nuclear');
  });

  it('uses known panel and layer keys without duplicate ids', () => {
    const ids = new Set<string>();
    for (const preset of MISSION_PRESETS) {
      assert.equal(ids.has(preset.id), false, `${preset.id} is duplicated`);
      ids.add(preset.id);
      assert.ok(preset.label.length > 0, `${preset.id} needs a label`);
      assert.ok(preset.description.length > 0, `${preset.id} needs a description`);
      assert.ok(preset.panels.includes('map'), `${preset.id} must include the map panel`);
      assert.ok(preset.panels.length > 3, `${preset.id} should enable a useful panel set`);
      assert.ok(preset.layers.length > 0, `${preset.id} should enable map layers`);
      assert.equal(new Set(preset.panels).size, preset.panels.length, `${preset.id} repeats panel ids`);
      assert.equal(new Set(preset.layers).size, preset.layers.length, `${preset.id} repeats layer ids`);

      for (const panelId of preset.panels) {
        assert.ok(ALL_PANELS[panelId], `${preset.id} references unknown panel ${panelId}`);
      }
      for (const layerId of preset.layers) {
        assert.ok(LAYER_REGISTRY[layerId], `${preset.id} references unknown layer ${String(layerId)}`);
      }
    }
  });

  it('returns null for unknown preset ids', () => {
    assert.equal(getMissionPreset('missing'), null);
    assert.equal(getMissionPreset(null), null);
    // Retired upstream personas no longer resolve to a preset.
    assert.equal(getMissionPreset('crisis-desk'), null);
  });
});

describe('applyMissionPresetToState', () => {
  it('lists Nuclear presets on nuclear and rejects them on any other variant id', () => {
    const nuclearIds = getMissionPresetsForVariant('nuclear').map((preset) => preset.id);
    assert.deepEqual(nuclearIds, ['nuclear-hub', 'nrc-operations', 'nrc-licensing', 'nrc-inspector']);
    // A persisted or URL-borne variant id from the upstream app must not
    // surface the nuclear workspace.
    assert.deepEqual(getMissionPresetsForVariant('full').map((preset) => preset.id), []);

    const before = makePanelSettings('nuclear');
    const snapshot = structuredClone(before);
    assert.throws(
      () => applyMissionPresetToState('nuclear-hub', before, NUCLEAR_DEFAULT_MAP_LAYERS, 'full'),
      /not available on this variant/,
    );
    assert.deepEqual(before, snapshot);
  });

  it('applies the Nuclear Facilities workspace, preserves dynamic panels, and leaves the market watchlist alone', () => {
    const originalWatchlist = '["AAPL","MSFT","NVDA"]';
    localStorage.setItem(MARKET_WATCHLIST_STORAGE_KEY, originalWatchlist);

    const current = makePanelSettings('nuclear');
    const applied = applyMissionPresetToState('nuclear-hub', current, NUCLEAR_DEFAULT_MAP_LAYERS, 'nuclear');

    assert.equal(applied.preset.id, 'nuclear-hub');
    assert.equal(applied.preset.view, 'america');
    assert.equal(applied.preset.timeRange, '7d');
    assert.equal(applied.panelSettings.map?.enabled, true);
    assert.deepEqual(applied.panelOrder, [
      'nuclear-hazards',
      'nuclear-reactor-status',
      'nuclear-events',
      'nuclear-regulatory-portal',
      'nuclear-facilities',
      'nuclear-regulatory',
      'nuclear-headlines',
      'nuclear-buildout',
    ]);
    for (const key of applied.panelOrder) {
      assert.equal(applied.panelSettings[key]?.enabled, true, `${key} should be enabled`);
    }
    // Native panels outside the mission stay off rather than leaking through.
    assert.equal(applied.panelSettings['nuclear-industry']?.enabled, false);
    assert.equal(applied.panelSettings.commodities?.enabled, false);
    assert.equal(applied.panelSettings['cw-market-note']?.enabled, true);
    assert.equal(applied.panelSettings['mcp-risk-feed']?.enabled, false);
    assert.equal(applied.mapLayers.usNuclearFacilities, true);
    assert.equal(applied.mapLayers.radiationWatch, false);
    assert.equal(applied.mapLayers.natural, true);
    assert.equal(applied.mapLayers.weather, true);
    assert.equal(applied.mapLayers.fires, false);
    assert.equal(applied.mapLayers.outages, false);
    assert.equal(applied.mapLayers.nuclear, false);
    assert.equal(applied.mapLayers.climate, false);
    assert.equal(localStorage.getItem(MARKET_WATCHLIST_STORAGE_KEY), originalWatchlist);

    const reset = resetMissionPresetState(applied.panelSettings, NUCLEAR_DEFAULT_MAP_LAYERS, 'nuclear');
    assert.deepEqual(reset.panelOrder, VARIANT_DEFAULTS.nuclear.filter((key) => key !== 'map'));
    assert.equal(reset.panelSettings['nuclear-regulatory']?.enabled, true);
    assert.equal(reset.panelSettings.commodities?.enabled, false);
    assert.equal(localStorage.getItem(MARKET_WATCHLIST_STORAGE_KEY), originalWatchlist);
  });

  it('filters enabled panels to the active variant instead of creating mini-variants', () => {
    for (const variant of VARIANTS) {
      const allowedPanels = new Set(VARIANT_DEFAULTS[variant] ?? []);
      for (const preset of MISSION_PRESETS) {
        if (!isMissionPresetAvailableForVariant(preset, variant)) continue;
        const applied = applyMissionPresetToState(
          preset.id,
          makePanelSettings(variant),
          defaultLayersFor(variant),
          variant,
        );
        for (const panelId of enabledPanelKeys(applied.panelSettings)) {
          if (panelId === 'map' || panelId === 'runtime-config' || panelId.startsWith('cw-') || panelId.startsWith('mcp-')) {
            continue;
          }
          assert.ok(
            allowedPanels.has(panelId),
            `${preset.id} enabled ${panelId} outside ${variant} variant defaults`,
          );
        }
      }
    }
  });

  it('falls back to variant defaults when a preset has too few matching panels', () => {
    // No shipped preset is sparse any more, so register a temporary one whose
    // panels barely overlap the nuclear catalog: it must not leave a
    // one-panel workspace behind.
    const presets = MISSION_PRESETS as MissionPreset[];
    const sparse: MissionPreset = {
      ...getMissionPreset('nuclear-hub')!,
      id: 'test-sparse' as MissionPresetId,
      panels: ['map', 'nuclear-events', 'not-a-nuclear-panel', 'another-missing-panel'],
    };
    presets.push(sparse);
    try {
      const applied = applyMissionPresetToState(
        sparse.id,
        makePanelSettings('nuclear'),
        NUCLEAR_DEFAULT_MAP_LAYERS,
        'nuclear',
      );
      assert.deepEqual(
        enabledWorkspacePanelKeys(applied.panelSettings),
        defaultWorkspacePanelKeys('nuclear'),
        'a sparse mission should fall back to nuclear defaults',
      );
      assert.deepEqual(applied.panelOrder, VARIANT_DEFAULTS.nuclear.filter((key) => key !== 'map'));
    } finally {
      presets.splice(presets.indexOf(sparse), 1);
    }

    const nuclearApplied = applyMissionPresetToState(
      'nrc-operations',
      makePanelSettings('nuclear'),
      NUCLEAR_DEFAULT_MAP_LAYERS,
      'nuclear',
    );
    assert.deepEqual(nuclearApplied.panelOrder.slice(0, 4), [
      'nuclear-hazards',
      'nuclear-events',
      'nuclear-reactor-status',
      'grid-alerts',
    ]);
    assert.notDeepEqual(
      enabledWorkspacePanelKeys(nuclearApplied.panelSettings),
      defaultWorkspacePanelKeys('nuclear'),
    );
  });

  it('never applies a preset as an empty or single-panel workspace', () => {
    for (const variant of VARIANTS) {
      for (const preset of MISSION_PRESETS) {
        if (!isMissionPresetAvailableForVariant(preset, variant)) continue;
        const applied = applyMissionPresetToState(
          preset.id,
          makePanelSettings(variant),
          defaultLayersFor(variant),
          variant,
        );
        assert.ok(
          enabledWorkspacePanelKeys(applied.panelSettings).length >= 2,
          `${variant}/${preset.id} should keep a useful workspace`,
        );
      }
    }
  });

  it('sanitizes preset layers through the variant allowlist', () => {
    for (const variant of VARIANTS) {
      const allowedLayers = getAllowedLayerKeys(variant);
      for (const preset of MISSION_PRESETS) {
        if (!isMissionPresetAvailableForVariant(preset, variant)) continue;
        const applied = applyMissionPresetToState(
          preset.id,
          makePanelSettings(variant),
          defaultLayersFor(variant),
          variant,
        );
        for (const [layerId, enabled] of Object.entries(applied.mapLayers)) {
          if (!enabled) continue;
          assert.ok(
            allowedLayers.has(layerId as keyof typeof LAYER_REGISTRY),
            `${preset.id} enabled layer ${layerId} outside ${variant} allowlist`,
          );
        }
      }
    }
    // Retired upstream layers stay off even when stale defaults carry them.
    const stale = { ...NUCLEAR_DEFAULT_MAP_LAYERS, cables: true, pipelines: true, datacenters: true };
    const applied = applyMissionPresetToState('nuclear-hub', makePanelSettings('nuclear'), stale, 'nuclear');
    assert.equal(applied.mapLayers.cables, false);
    assert.equal(applied.mapLayers.pipelines, false);
    assert.equal(applied.mapLayers.datacenters, false);
  });
});

describe('resetMissionPresetState', () => {
  it('restores active variant defaults and preserves dynamic panels', () => {
    const nuclear = makePanelSettings('nuclear');
    nuclear['nuclear-headlines']!.enabled = false;
    nuclear['cw-market-note']!.enabled = true;
    const nuclearReset = resetMissionPresetState(nuclear, NUCLEAR_DEFAULT_MAP_LAYERS, 'nuclear');
    assert.deepEqual(nuclearReset.panelOrder, VARIANT_DEFAULTS.nuclear.filter((key) => key !== 'map'));
    assert.equal(nuclearReset.panelSettings.map?.enabled, true);
    assert.equal(nuclearReset.panelSettings['nuclear-reactor-status']?.enabled, true);
    assert.equal(
      nuclearReset.panelSettings['nuclear-headlines']?.enabled,
      getEffectivePanelConfig('nuclear-headlines', 'nuclear').enabled,
    );
    assert.equal(nuclearReset.panelSettings['cw-market-note']?.enabled, true);
    assert.deepEqual(nuclearReset.mapLayers, NUCLEAR_DEFAULT_MAP_LAYERS);
  });
});

describe('mission preset renderer filtering', () => {
  it('removes layers the globe cannot paint while keeping executable hazard layers', () => {
    const applied = applyMissionPresetToState(
      'nuclear-hub',
      makePanelSettings('nuclear'),
      NUCLEAR_DEFAULT_MAP_LAYERS,
      'nuclear',
    );
    assert.equal(applied.mapLayers.usNuclearFacilities, true);

    const globe = filterMissionLayersForRenderer(applied.mapLayers, 'globe', NUCLEAR_DEFAULT_MAP_LAYERS);
    assert.equal(globe.usNuclearFacilities, false);
    assert.equal(globe.natural, true);
    assert.equal(globe.weather, true);

    const svg = filterMissionLayersForRenderer(applied.mapLayers, 'svg', NUCLEAR_DEFAULT_MAP_LAYERS);
    assert.equal(svg.usNuclearFacilities, true, 'the SVG fallback paints the facility registry');
  });

  it('also filters fallback layers when every preset layer is renderer-incompatible', () => {
    const presetLayers = { ...DEFAULT_MAP_LAYERS };
    for (const key of Object.keys(presetLayers) as Array<keyof typeof presetLayers>) {
      presetLayers[key] = false;
    }
    presetLayers.diseaseOutbreaks = true;

    const fallbackLayers = { ...DEFAULT_MAP_LAYERS, diseaseOutbreaks: true };
    const filtered = filterMissionLayersForRenderer(presetLayers, 'svg', fallbackLayers);

    assert.equal(filtered.diseaseOutbreaks, false);
    assert.ok(Object.values(filtered).some(Boolean), 'filtered fallback should keep executable default layers');
  });
});

describe('mission preset persistence', () => {
  it('saves, loads, clears, and dismisses mission state', () => {
    assert.equal(loadStoredMissionPreset(), null);
    assert.equal(isMissionPresetPromptDismissed(), false);

    saveMissionPreset('nuclear-hub');

    assert.equal(localStorage.getItem(MISSION_PRESET_STORAGE_KEY), 'nuclear-hub');
    assert.equal(localStorage.getItem(MISSION_PRESET_DISMISSED_KEY), '1');
    assert.equal(loadStoredMissionPreset()?.id, 'nuclear-hub');
    assert.equal(isMissionPresetPromptDismissed(), true);

    clearMissionPreset();

    assert.equal(loadStoredMissionPreset(), null);
    assert.equal(localStorage.getItem(MISSION_PRESET_STORAGE_KEY), null);
    assert.equal(isMissionPresetPromptDismissed(), true);
  });

  it('treats unknown and retired stored ids as absent', () => {
    localStorage.setItem(MISSION_PRESET_STORAGE_KEY, 'stale');
    assert.equal(loadStoredMissionPreset(), null);
    localStorage.setItem(MISSION_PRESET_STORAGE_KEY, 'osint-newsroom');
    assert.equal(loadStoredMissionPreset(), null);
  });

  it('ignores a stored Nuclear Facilities preset on a non-nuclear variant', () => {
    localStorage.setItem(MISSION_PRESET_STORAGE_KEY, 'nuclear-hub');
    assert.equal(loadStoredMissionPreset('full'), null);
    assert.equal(loadStoredMissionPreset('nuclear')?.id, 'nuclear-hub');
  });

  it('does not throw when storage is unavailable', () => {
    defineLocalStorage({
      getItem() { throw new Error('blocked'); },
      setItem() { throw new Error('blocked'); },
      removeItem() { throw new Error('blocked'); },
    });

    assert.doesNotThrow(() => saveMissionPreset('nuclear-hub'));
    assert.equal(loadStoredMissionPreset()?.id, 'nuclear-hub');
    assert.doesNotThrow(() => clearMissionPreset());
    assert.doesNotThrow(() => dismissMissionPresetPrompt());
    assert.equal(loadStoredMissionPreset(), null);
    assert.equal(isMissionPresetPromptDismissed(), true);
  });

  it('publishes same-tab mission changes and isolates listener failures', () => {
    const seen: Array<string | null> = [];
    const stopThrowing = onMissionPresetChange(() => { throw new Error('consumer failed'); });
    const stop = onMissionPresetChange((preset) => seen.push(preset?.id ?? null));

    saveMissionPreset('nuclear-hub');
    clearMissionPreset();

    assert.deepEqual(seen, ['nuclear-hub', null]);
    stopThrowing();
    stop();
    saveMissionPreset('nuclear-hub');
    assert.deepEqual(seen, ['nuclear-hub', null]);
  });
});

type MissionTestCallbacks = {
  appliedOrders: string[][];
  appliedOrderArgs: Array<string[] | undefined>;
  loadDataForLayer: string[];
  stopLayerActivity: string[];
  loadAllDataCalls: number;
  syncDataFreshnessCalls: number;
  mountLiveNewsCalls: number;
  waitForAisCalls: number;
  applyPanelSettingsCalls: number;
};

type MissionHarness = {
  ctx: {
    panelSettings: Record<string, PanelConfig>;
    mapLayers: MapLayers;
    map: ReturnType<typeof makeMapSpy>;
    unifiedSettings: { refreshes: number; refreshPanelToggles(): void };
  };
  callbacks: MissionTestCallbacks;
  manager: EventHandlerManagerCtor extends new (...args: unknown[]) => infer Instance ? Instance & Record<string, (arg?: unknown) => void> : never;
  storage: MemoryStorage;
};

function activeLayers(layers: MapLayers): string[] {
  return Object.entries(layers)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key)
    .sort();
}

function readJsonStorage<T>(key: string): T {
  const raw = localStorage.getItem(key);
  assert.ok(raw, `${key} should be persisted`);
  return JSON.parse(raw) as T;
}

function latestUrl(): URL {
  const history = globalThis.history as unknown as { latestUrl: string };
  assert.ok(history.latestUrl, 'URL state should have been synced');
  return new URL(history.latestUrl);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForMissionTimers(): Promise<void> {
  await wait(320);
}

function makeMapSpy(options: { isGlobe?: boolean; isDeckGLActive?: boolean } = {}) {
  const state = {
    view: 'global',
    zoom: 2.3,
    timeRange: '7d',
    layers: { ...NUCLEAR_DEFAULT_MAP_LAYERS },
  };
  const calls = {
    setLayers: [] as MapLayers[],
    setView: [] as Array<{ view: string; zoom?: number }>,
    setTimeRange: [] as string[],
    setLayerLoading: [] as Array<{ layer: string; loading: boolean }>,
  };
  return {
    calls,
    setLayers(layers: MapLayers) {
      calls.setLayers.push({ ...layers });
      state.layers = { ...layers };
    },
    setView(view: string, zoom?: number) {
      calls.setView.push({ view, zoom });
      state.view = view;
      state.zoom = zoom ?? (view === 'global' ? 2.3 : state.zoom);
    },
    setTimeRange(timeRange: string) {
      calls.setTimeRange.push(timeRange);
      state.timeRange = timeRange;
    },
    getState() {
      return { ...state };
    },
    getCenter() {
      return { lat: 0, lon: 0 };
    },
    isGlobeMode() {
      return options.isGlobe ?? false;
    },
    isDeckGLActive() {
      return options.isDeckGLActive ?? true;
    },
    setLayerLoading(layer: string, loading: boolean) {
      calls.setLayerLoading.push({ layer, loading });
    },
  };
}

function createMissionHarness(options: {
  mobile?: boolean;
  storage?: MemoryStorage;
  map?: ReturnType<typeof makeMapSpy>;
  freeTierFallback?: boolean;
  onApplyPanels?: (settings: Record<string, PanelConfig>) => void;
} = {}): MissionHarness {
  const storage = options.storage ?? new MemoryStorage();
  defineLocalStorage(storage);
  const document = defineBrowserGlobals();
  const mount = document.createElement('span');
  mount.id = 'missionPresetMount';
  document.body.appendChild(mount);

  const callbacks: MissionTestCallbacks = {
    appliedOrders: [],
    appliedOrderArgs: [],
    loadDataForLayer: [],
    stopLayerActivity: [],
    loadAllDataCalls: 0,
    syncDataFreshnessCalls: 0,
    mountLiveNewsCalls: 0,
    waitForAisCalls: 0,
    applyPanelSettingsCalls: 0,
  };
  const unifiedSettings = {
    refreshes: 0,
    refreshPanelToggles() {
      this.refreshes += 1;
    },
  };
  const ctx = {
    map: options.map ?? makeMapSpy(),
    isMobile: options.mobile ?? false,
    isDesktopApp: false,
    container: document.body,
    panels: {},
    newsPanels: {},
    panelSettings: makePanelSettings('nuclear'),
    mapLayers: { ...NUCLEAR_DEFAULT_MAP_LAYERS },
    allNews: [],
    newsByCategory: {},
    latestMarkets: [],
    latestPredictions: [],
    latestClusters: [],
    intelligenceCache: {},
    cyberThreatsCache: null,
    disabledSources: new Set<string>(),
    currentTimeRange: '7d',
    inFlight: new Set<string>(),
    seenGeoAlerts: new Set<string>(),
    monitors: [],
    signalModal: null,
    statusPanel: null,
    searchModal: null,
    findingsBadge: null,
    breakingBanner: null,
    playbackControl: null,
    exportPanel: null,
    unifiedSettings,
    pizzintIndicator: null,
    correlationEngine: null,
    llmStatusIndicator: null,
    countryBriefPage: null,
    countryTimeline: null,
    positivePanel: null,
    countersPanel: null,
    progressPanel: null,
    breakthroughsPanel: null,
    heroPanel: null,
    digestPanel: null,
    speciesPanel: null,
    renewablePanel: null,
    authModal: null,
    authHeaderWidget: null,
    tvMode: null,
    happyAllItems: [],
    isDestroyed: false,
    isPlaybackMode: false,
    isIdle: false,
    initialLoadComplete: true,
    resolvedLocation: 'global',
    activeChokepoint: null,
    initialUrlState: null,
    PANEL_ORDER_KEY: 'panel-order',
    PANEL_SPANS_KEY: 'panel-spans',
  };

  const manager = new EventHandlerManager(ctx, {
    updateSearchIndex() {},
    loadAllData: async () => { callbacks.loadAllDataCalls += 1; },
    flushStaleRefreshes() {},
    setHiddenSince() {},
    loadDataForLayer: (layer: string) => callbacks.loadDataForLayer.push(layer),
    waitForAisData: () => { callbacks.waitForAisCalls += 1; },
    syncDataFreshnessWithLayers: () => { callbacks.syncDataFreshnessCalls += 1; },
    applyPanelSettings: () => {
      callbacks.applyPanelSettingsCalls += 1;
      options.onApplyPanels?.(ctx.panelSettings);
    },
    applySavedPanelOrder: (panelOrder?: string[]) => {
      callbacks.appliedOrderArgs.push(panelOrder);
      callbacks.appliedOrders.push([...(panelOrder ?? [])]);
    },
    stopLayerActivity: (layer: keyof MapLayers) => callbacks.stopLayerActivity.push(String(layer)),
    mountLiveNewsIfReady: () => { callbacks.mountLiveNewsCalls += 1; },
    isFreeTierFallbackActive: () => options.freeTierFallback === true,
  });

  return { ctx, callbacks, manager: manager as MissionHarness['manager'], storage };
}

describe('mission preset shell integration', () => {
  it('renders the header workspace selector when multiple NRC presets are available', () => {
    const { manager } = createMissionHarness();
    const mobileItem = document.createElement('button');
    mobileItem.id = 'mobileMenuMission';
    document.body.appendChild(mobileItem);

    manager.setupMissionPresets();

    assert.notEqual(document.getElementById('missionPresetBtn'), null, 'multi-preset dashboard renders the header selector');
    assert.notEqual(document.getElementById('mobileMenuMission'), null, 'the mobile menu entry is retained when multiple presets exist');
  });

  it('keeps the header control rendered after a preset apply or reset', async () => {
    const { manager } = createMissionHarness();
    manager.setupMissionPresets();
    manager.applyMissionPreset('nrc-operations');
    assert.notEqual(document.getElementById('missionPresetBtn'), null, 'apply keeps the multi-preset control visible');
    manager.resetMissionPreset();
    assert.notEqual(document.getElementById('missionPresetBtn'), null, 'reset keeps the multi-preset control visible');
    await waitForMissionTimers();
  });

  it('opens the WebMCP mission picker in the viewport mode', () => {
    const opened: Array<{ id: string | undefined; mobile: unknown }> = [];

    const desktop = createMissionHarness();
    desktop.manager.setupMissionPresets();
    desktop.manager.openMissionPresetPopover = (anchor: unknown, mobile: unknown) => {
      opened.push({ id: (anchor as { id?: string } | null)?.id, mobile });
    };
    desktop.manager.openMissionPresetPickerForWebMcp();
    assert.deepEqual(opened, [{ id: 'missionPresetBtn', mobile: false }],
      'with multiple presets the desktop picker anchors to the header control');

    opened.length = 0;
    const mobileHarness = createMissionHarness({ mobile: true });
    mobileHarness.manager.setupMissionPresets();
    const mobileItem = document.createElement('button');
    mobileItem.id = 'mobileMenuMission';
    document.body.appendChild(mobileItem);
    mobileHarness.manager.openMissionPresetPopover = (anchor: unknown, mobile: unknown) => {
      opened.push({ id: (anchor as { id?: string } | null)?.id, mobile });
    };
    mobileHarness.manager.openMissionPresetPickerForWebMcp();
    assert.deepEqual(
      opened,
      [{ id: 'mobileMenuMission', mobile: true }],
      'mobile WebMCP opens should use the menu trigger and mobile popover mode',
    );
  });

  it('tags agent-applied presets and suppresses the panel views they trigger', async () => {
    const { manager } = createMissionHarness();
    (globalThis as { __missionAnalytics?: unknown[] }).__missionAnalytics = [];

    (manager as unknown as { applyMissionPreset(id: string, source?: 'user' | 'agent'): void })
      .applyMissionPreset('nuclear-hub', 'agent');
    await waitForMissionTimers();

    const emitted = ((globalThis as { __missionAnalytics?: Array<{ name: string; args: unknown[] }> }).__missionAnalytics ?? []);
    const selected = emitted.filter((call) => call.name === 'trackMissionSelected');
    assert.deepEqual(selected.map((call) => call.args), [['nuclear-hub', 'agent']]);
    const suppressed = emitted
      .filter((call) => call.name === 'suppressNextAgentPanelView')
      .map((call) => call.args[0]);
    assert.ok(suppressed.length > 0, 'agent apply must suppress the panel views it triggers');
    assert.ok(suppressed.includes('nuclear-reactor-status'),
      "nuclear-hub enables 'nuclear-reactor-status' — its agent-triggered mount must not count as a human panel view");
  });

  it('applies a preset through the real manager path and resets state, storage, layers, map view, and URL to defaults', async () => {
    const { ctx, callbacks, manager } = createMissionHarness();
    const baselineWorkspace = defaultWorkspacePanelKeys('nuclear');
    const baselineLayers = activeLayers(NUCLEAR_DEFAULT_MAP_LAYERS);
    // Start from a layer state the mission changes in both directions.
    ctx.mapLayers = { ...NUCLEAR_DEFAULT_MAP_LAYERS, weather: false, climate: true };

    (globalThis as { __missionAnalytics?: unknown[] }).__missionAnalytics = [];
    manager.applyMissionPreset('nuclear-hub');
    await waitForMissionTimers();

    // The funnel emission is part of the apply contract: mission-selected
    // fires through the real pipeline with the user source, and a user apply
    // must NOT suppress panel views (that guard is agent-only).
    const emitted = ((globalThis as { __missionAnalytics?: Array<{ name: string; args: unknown[] }> }).__missionAnalytics ?? []);
    const selected = emitted.filter((call) => call.name === 'trackMissionSelected');
    assert.deepEqual(selected.map((call) => call.args), [['nuclear-hub', 'user']]);
    assert.equal(emitted.some((call) => call.name === 'suppressNextAgentPanelView'), false);

    assert.equal(ctx.panelSettings['nuclear-reactor-status']?.enabled, true);
    assert.equal(ctx.panelSettings['nuclear-headlines']?.enabled, true);
    assert.equal(ctx.panelSettings['nuclear-industry']?.enabled, false);
    assert.deepEqual(callbacks.appliedOrders[0]?.slice(0, 3), ['nuclear-hazards', 'nuclear-reactor-status', 'nuclear-events']);
    assert.equal(localStorage.getItem(MISSION_PRESET_STORAGE_KEY), 'nuclear-hub');
    assert.deepEqual(readJsonStorage<string[]>('panel-order'), callbacks.appliedOrders[0]);
    assert.equal(readJsonStorage<MapLayers>('worldmonitor-layers').weather, true);
    assert.equal(readJsonStorage<MapLayers>('worldmonitor-layers').climate, false);
    assert.deepEqual(ctx.map.calls.setView.at(-1), { view: 'america', zoom: 3.2 });
    assert.equal(ctx.map.calls.setTimeRange.at(-1), '7d');
    assert.ok(
      callbacks.applyPanelSettingsCalls >= 1,
      'a preset that flips panels must push them onto the live dashboard, not just persist them (#6379)',
    );
    assert.ok(callbacks.loadDataForLayer.includes('weather'), 'newly enabled layers should load data');
    assert.equal(callbacks.loadDataForLayer.includes('climate'), false, 'disabled layers must not load');
    const analytics = (globalThis as { __missionAnalytics?: Array<{ name: string; args: unknown[] }> }).__missionAnalytics ?? [];
    assert.ok(
      analytics.some((entry) => entry.name === 'trackMapLayerToggle' && entry.args[0] === 'weather' && entry.args[1] === true),
      'programmatic layer analytics should be emitted for apply transitions',
    );
    assert.ok(
      analytics.some((entry) => entry.name === 'trackMapLayerToggle' && entry.args[0] === 'climate' && entry.args[1] === false),
      'programmatic layer analytics should be emitted for disabled layers too',
    );
    const freshness = (globalThis as { __missionFreshness?: Array<[string, boolean]> }).__missionFreshness ?? [];
    assert.ok(freshness.some(([source, enabled]) => source === 'climate' && enabled === false),
      'disabling a layer must turn its freshness source off');
    assert.equal(latestUrl().searchParams.get('layers')?.split(',').includes('weather'), true);
    assert.ok(callbacks.loadAllDataCalls >= 1, 'apply schedules a data refresh');

    manager.resetMissionPreset();
    await waitForMissionTimers();

    assert.equal(localStorage.getItem(MISSION_PRESET_STORAGE_KEY), null);
    assert.deepEqual(enabledWorkspacePanelKeys(ctx.panelSettings), baselineWorkspace);
    assert.deepEqual(activeLayers(ctx.mapLayers), baselineLayers);
    assert.deepEqual(readJsonStorage<string[]>('panel-order'), VARIANT_DEFAULTS.nuclear.filter((key) => key !== 'map'));
    assert.deepEqual(activeLayers(readJsonStorage<MapLayers>('worldmonitor-layers')), baselineLayers);
    assert.deepEqual(callbacks.appliedOrders.at(-1), VARIANT_DEFAULTS.nuclear.filter((key) => key !== 'map'));
    assert.deepEqual(ctx.map.calls.setView.at(-1), { view: 'america', zoom: undefined });
    assert.equal(ctx.map.calls.setTimeRange.at(-1), '7d');
    assert.equal(latestUrl().searchParams.get('view'), 'america');
    assert.equal(latestUrl().searchParams.get('timeRange'), '7d');
    assert.deepEqual((latestUrl().searchParams.get('layers') ?? '').split(',').sort(), baselineLayers);
  });

  it('filters renderer-incompatible preset layers before persisting or running side effects on the globe', async () => {
    const { ctx, callbacks, manager } = createMissionHarness({
      map: makeMapSpy({ isGlobe: true }),
    });
    ctx.mapLayers = { ...NUCLEAR_DEFAULT_MAP_LAYERS, usNuclearFacilities: false, weather: false };

    manager.applyMissionPreset('nuclear-hub');
    await waitForMissionTimers();

    assert.equal(ctx.mapLayers.usNuclearFacilities, false);
    assert.equal(readJsonStorage<MapLayers>('worldmonitor-layers').usNuclearFacilities, false);
    assert.equal(ctx.mapLayers.weather, true);
    assert.ok(callbacks.loadDataForLayer.includes('weather'));
    assert.equal(callbacks.loadDataForLayer.includes('usNuclearFacilities'), false);
  });

  for (const action of ['applyMissionPreset', 'applyMissionPresetForWebMcp', 'resetMissionPreset'] as const) {
    for (const access of [
      { label: 'settled free', premium: false, tierResolved: true, fallback: false, capped: true },
      { label: 'pending', premium: false, tierResolved: false, fallback: false, capped: false },
      { label: 'fallback free', premium: false, tierResolved: false, fallback: true, capped: true },
      { label: 'Pro', premium: true, tierResolved: true, fallback: false, capped: false },
      { label: 'Pro during fallback', premium: true, tierResolved: false, fallback: true, capped: false },
    ]) {
      it(`${action} commits the correct panel limit for ${access.label}`, () => {
        setMissionAccess(access);
        let rendered: Record<string, PanelConfig> | undefined;
        const { ctx, manager } = createMissionHarness({
          freeTierFallback: access.fallback,
          onApplyPanels: (settings) => {
            rendered = structuredClone(settings);
            assert.deepEqual(readJsonStorage('worldmonitor-panels'), settings,
              'the same selection must be persisted before rendering');
          },
        });
        // Retained MCP panels count toward the cap and can overflow a small mission.
        for (let i = 0; i < FREE_MAX_PANELS; i++) {
          ctx.panelSettings[`mcp-feed-${i}`] = { name: `Feed ${i}`, enabled: true, priority: 99 };
        }
        const candidate = action === 'resetMissionPreset'
          ? resetMissionPresetState(ctx.panelSettings, NUCLEAR_DEFAULT_MAP_LAYERS, 'nuclear').panelSettings
          : applyMissionPresetToState('nuclear-hub', ctx.panelSettings, NUCLEAR_DEFAULT_MAP_LAYERS, 'nuclear').panelSettings;
        assert.ok(countFreePanelCapUsage(candidate) > FREE_MAX_PANELS);
        manager[action]('nuclear-hub');
        assert.deepEqual(rendered, ctx.panelSettings);
        assert.equal(ctx.panelSettings.map?.enabled, true);
        if (access.capped) {
          assert.equal(countFreePanelCapUsage(ctx.panelSettings), FREE_MAX_PANELS);
          assert.equal(ctx.panelSettings['cw-market-note']?.enabled, false);
          assert.equal(ctx.panelSettings['cw-market-note']?.proGated, true);
          assert.deepEqual(enabledPanelKeys(restoreProGatedPanels(ctx.panelSettings)), enabledPanelKeys(candidate),
            'an upgrade can restore the panels disabled by this gate');
        } else {
          assert.deepEqual(ctx.panelSettings, candidate, 'Pro and pending layouts keep the exact mission selection');
        }
      });
    }
  }

  it('caps the live reset even when storage writes fail', () => {
    setMissionAccess({ premium: false, tierResolved: true });
    const storage = new MemoryStorage();
    storage.throwOnSet = true;
    let renderedCount = -1;
    const { ctx, manager } = createMissionHarness({
      storage,
      onApplyPanels: (settings) => { renderedCount = countFreePanelCapUsage(settings); },
    });
    for (let i = 0; i < FREE_MAX_PANELS; i++) {
      ctx.panelSettings[`mcp-feed-${i}`] = { name: `Feed ${i}`, enabled: true, priority: 99 };
    }
    manager.resetMissionPreset();
    assert.equal(countFreePanelCapUsage(ctx.panelSettings), FREE_MAX_PANELS);
    assert.equal(renderedCount, FREE_MAX_PANELS);
  });

  it('still applies in-memory panel order and reset order when storage writes fail', async () => {
    const storage = new MemoryStorage();
    storage.throwOnSet = true;
    const { ctx, callbacks, manager } = createMissionHarness({ storage });

    assert.doesNotThrow(() => manager.applyMissionPreset('nuclear-hub'));
    await waitForMissionTimers();

    assert.equal(ctx.panelSettings['nuclear-reactor-status']?.enabled, true);
    assert.deepEqual(callbacks.appliedOrders[0]?.slice(0, 4), [
      'nuclear-hazards', 'nuclear-reactor-status', 'nuclear-events', 'nuclear-regulatory-portal',
    ]);
    assert.equal(localStorage.getItem(MISSION_PRESET_STORAGE_KEY), null);

    assert.doesNotThrow(() => manager.resetMissionPreset());
    await waitForMissionTimers();

    assert.deepEqual(enabledWorkspacePanelKeys(ctx.panelSettings), defaultWorkspacePanelKeys('nuclear'));
    assert.deepEqual(callbacks.appliedOrders.at(-1), VARIANT_DEFAULTS.nuclear.filter((key) => key !== 'map'));
  });

  it('restores prior ultra-wide bottom-panel IDs when a WebMCP preset apply fails after persist', async () => {
    const { ctx, callbacks, manager } = createMissionHarness();
    const priorOrder = ['nuclear-headlines', 'nuclear-regulatory', 'energy'];
    const priorBottom = ['nuclear-regulatory'];
    localStorage.setItem('panel-order', JSON.stringify(priorOrder));
    localStorage.setItem('panel-order-bottom-set', JSON.stringify(priorBottom));

    let failOnce = true;
    const originalRefresh = ctx.unifiedSettings.refreshPanelToggles.bind(ctx.unifiedSettings);
    ctx.unifiedSettings.refreshPanelToggles = () => {
      if (failOnce) {
        failOnce = false;
        throw new Error('commit failed after persist');
      }
      originalRefresh();
    };

    assert.throws(
      () => manager.applyMissionPresetForWebMcp('nuclear-hub'),
      /commit failed after persist/,
    );

    assert.deepEqual(readJsonStorage<string[]>('panel-order'), priorOrder);
    assert.deepEqual(readJsonStorage<string[]>('panel-order-bottom-set'), priorBottom);
    assert.equal(localStorage.getItem(MISSION_PRESET_STORAGE_KEY), null, 'rollback restores the absent mission');
    assert.equal(
      callbacks.appliedOrderArgs.at(-1),
      undefined,
      'rollback must reload layout from storage instead of forcing an empty bottom set',
    );
    await waitForMissionTimers();
  });

  it('restores legacy bottom-panel IDs when -bottom-set is absent during WebMCP rollback', async () => {
    const { ctx, manager } = createMissionHarness();
    const priorOrder = ['nuclear-headlines', 'nuclear-regulatory'];
    const priorBottom = ['nuclear-headlines'];
    localStorage.setItem('panel-order', JSON.stringify(priorOrder));
    localStorage.setItem('panel-order-bottom', JSON.stringify(priorBottom));

    let failOnce = true;
    ctx.unifiedSettings.refreshPanelToggles = () => {
      if (failOnce) {
        failOnce = false;
        throw new Error('commit failed after persist');
      }
    };

    assert.throws(
      () => manager.applyMissionPresetForWebMcp('nuclear-hub'),
      /commit failed after persist/,
    );

    assert.deepEqual(readJsonStorage<string[]>('panel-order'), priorOrder);
    assert.deepEqual(readJsonStorage<string[]>('panel-order-bottom-set'), priorBottom);
    await waitForMissionTimers();
  });
});
