// Power grid alerts envelope: ISO/RTO operating conditions, EIA-930 demand,
// grid-relevant NWS hazard alerts mapped to operator footprints, and NOAA SWPC
// geomagnetic state, assessed into a per-region impact score. Published by
// scripts/seed-grid-alerts.mjs every 10 minutes to `energy:grid-alerts:v1`
// and read here through the on-demand bootstrap key `gridAlerts`.
//
// The panel and the DeckGL layer both consume the same snapshot, so the last
// accepted envelope is memoized here: the map layer must never trigger a
// second CDN read for a payload the panel already holds.

import { createCircuitBreaker } from '@/utils';
import { ensureHydrated } from '@/services/bootstrap';
import { getByokApiKey } from '@/services/byok-keys';
import {
  PUBLIC_SWPC_KP_URL,
  PUBLIC_SWPC_SCALES_URL,
  parseEia930NuclearJson,
  parseSwpcSpaceWeather,
} from '../../shared/public-federal-hazards';

export type GridStatusLevel = 'normal' | 'watch' | 'advisory' | 'conservative' | 'eea1' | 'eea2' | 'eea3' | 'unknown';
export type GridImpactBand = 'low' | 'watch' | 'elevated' | 'critical';
export type GridAlertKind = 'operator' | 'weather' | 'space';
export type GridAlertLevel = 'emergency' | 'warning' | 'advisory' | 'info';
export type GridHazardCategory = 'winter' | 'tropical' | 'cold' | 'heat' | 'wind' | 'storm' | 'fire' | 'flood';

export interface GridRegionMetrics {
  demandMw: number | null;
  demandAt: string | null;
  forecastMw: number | null;
  peakForecastMw: number | null;
  capacityMw: number | null;
  netGenerationMw: number | null;
  interchangeMw: number | null;
  prcMw: number | null;
  reservePct: number | null;
  demandVsForecastPct: number | null;
  demandHistory: Array<[string, number]>;
}

export interface GridRegion {
  id: string;
  name: string;
  kind: 'iso' | 'ba';
  operator: string | null;
  interconnection: 'eastern' | 'western' | 'ercot';
  states: string[];
  centroid: [number, number];
  status: GridStatusLevel;
  statusText: string;
  statusUpdatedAt: string | null;
  metrics: GridRegionMetrics;
  hazards: { alertCount: number; categories: Partial<Record<GridHazardCategory, number>>; topEvent: string | null };
  space: { gicExposure: 'high' | 'moderate' | 'low' | 'unknown'; gNow: number };
  impact: { score: number; band: GridImpactBand; drivers: string[] };
  dataSources: string[];
}

export interface GridAlert {
  id: string;
  source: string;
  kind: GridAlertKind;
  level: GridAlertLevel;
  title: string;
  detail: string;
  event?: string;
  category?: GridHazardCategory;
  areaDesc?: string;
  regionIds: string[];
  issuedAt: string | null;
  expires: string | null;
  centroid?: [number, number] | null;
  url?: string | null;
}

export interface GridHazardImpact {
  regionId: string;
  regionName: string;
  score: number;
  band: GridImpactBand;
  drivers: string[];
  hazardCategories: Partial<Record<GridHazardCategory, number>>;
  alertIds: string[];
}

export interface GridSpaceDay { date: string | null; g: number; gText: string; s: number; r: number; rMinorProb: number | null; rMajorProb: number | null }

export interface GridSpaceWeather {
  current: GridSpaceDay;
  forecast: GridSpaceDay[];
  kp: number | null;
  kpAt: string | null;
  exposure: Array<{ regionId: string; exposure: 'high' | 'moderate' | 'low' | 'unknown'; points: number }>;
}

export interface GridSourceStatus {
  id: string;
  label: string;
  url: string | null;
  ok: boolean;
  fetchedAt: string;
  latencyMs: number;
  error?: string;
  status?: string;
  records?: number;
  g?: number;
}

export interface GridAlertsSummary {
  overall: 'normal' | 'watch' | 'elevated' | 'critical';
  regionsAssessed: number;
  regionsStressed: number;
  alertCount: number;
  emergencyCount: number;
  weatherAlertCount: number;
  weatherAlertTotal: number;
  worstRegionId: string | null;
  worstScore: number;
  gNow: number;
  gForecastMax: number;
  kp: number | null;
  sourcesOk: number;
  sourcesTotal: number;
}

export interface GridAlertsEnvelope {
  schemaVersion: number;
  generatedAt: string;
  summary: GridAlertsSummary;
  regions: GridRegion[];
  alerts: GridAlert[];
  impacts: GridHazardImpact[];
  space: GridSpaceWeather | null;
  sources: GridSourceStatus[];
  statusLevels: GridStatusLevel[];
  attribution: { notice: string; sources: Array<{ id: string; name: string; url: string }> };
}

export const EMPTY_GRID_ALERTS: GridAlertsEnvelope = Object.freeze({
  schemaVersion: 1,
  generatedAt: '',
  summary: {
    overall: 'normal', regionsAssessed: 0, regionsStressed: 0, alertCount: 0, emergencyCount: 0, weatherAlertCount: 0, weatherAlertTotal: 0,
    worstRegionId: null, worstScore: 0, gNow: 0, gForecastMax: 0, kp: null, sourcesOk: 0, sourcesTotal: 0,
  },
  regions: [],
  alerts: [],
  impacts: [],
  space: null,
  sources: [],
  statusLevels: [],
  attribution: { notice: '', sources: [] },
}) as GridAlertsEnvelope;

const breaker = createCircuitBreaker<GridAlertsEnvelope>({ name: 'Grid Alerts', cacheTtlMs: 5 * 60 * 1000 });

let lastAccepted: GridAlertsEnvelope | null = null;

function isEnvelope(value: unknown): value is GridAlertsEnvelope {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<GridAlertsEnvelope>;
  return Array.isArray(v.regions) && Array.isArray(v.alerts) && Array.isArray(v.sources) && typeof v.generatedAt === 'string' && !!v.summary;
}

/** Normalize the published payload; `_seed` envelopes are already unwrapped by the bootstrap reader. */
export function toGridAlertsEnvelope(raw: unknown): GridAlertsEnvelope {
  const data = raw && typeof raw === 'object' && 'data' in (raw as Record<string, unknown>) && !('regions' in (raw as Record<string, unknown>))
    ? (raw as { data: unknown }).data
    : raw;
  if (!isEnvelope(data)) return EMPTY_GRID_ALERTS;
  return {
    ...EMPTY_GRID_ALERTS,
    ...data,
    impacts: Array.isArray(data.impacts) ? data.impacts : [],
    space: data.space ?? null,
    statusLevels: Array.isArray(data.statusLevels) ? data.statusLevels : EMPTY_GRID_ALERTS.statusLevels,
    attribution: data.attribution ?? EMPTY_GRID_ALERTS.attribution,
  };
}

const STANDALONE_GRID_REGIONS: Array<{
  id: string;
  name: string;
  eiaCode: string;
  interconnection: 'eastern' | 'western' | 'ercot';
  states: string[];
  centroid: [number, number];
  gicExposure: 'high' | 'moderate' | 'low';
}> = [
  { id: 'pjm', name: 'PJM Interconnection', eiaCode: 'PJM', interconnection: 'eastern', states: ['PA', 'NJ', 'MD', 'VA', 'OH', 'IL', 'MI'], centroid: [-78.5, 40.0], gicExposure: 'high' },
  { id: 'miso', name: 'MISO (Midcontinent ISO)', eiaCode: 'MISO', interconnection: 'eastern', states: ['LA', 'MS', 'AR', 'MO', 'IA', 'MN', 'WI', 'MI', 'IL', 'IN'], centroid: [-90.5, 39.0], gicExposure: 'moderate' },
  { id: 'nyiso', name: 'NYISO (New York)', eiaCode: 'NYIS', interconnection: 'eastern', states: ['NY'], centroid: [-75.5, 43.0], gicExposure: 'high' },
  { id: 'isone', name: 'ISO New England', eiaCode: 'ISNE', interconnection: 'eastern', states: ['CT', 'NH', 'MA'], centroid: [-72.0, 42.5], gicExposure: 'high' },
  { id: 'ercot', name: 'ERCOT (Texas)', eiaCode: 'ERCO', interconnection: 'ercot', states: ['TX'], centroid: [-98.5, 31.2], gicExposure: 'low' },
  { id: 'caiso', name: 'CAISO (California)', eiaCode: 'CISO', interconnection: 'western', states: ['CA'], centroid: [-120.0, 36.5], gicExposure: 'low' },
  { id: 'spp', name: 'Southwest Power Pool', eiaCode: 'SWPP', interconnection: 'eastern', states: ['KS', 'NE', 'OK'], centroid: [-98.0, 37.5], gicExposure: 'moderate' },
];

async function buildStandaloneGridAlerts(): Promise<GridAlertsEnvelope> {
  const nowIso = new Date().toISOString();
  const sources: GridSourceStatus[] = [];

  // 1. Zero-key NOAA SWPC geomagnetic state
  let swpc = parseSwpcSpaceWeather(null, null);
  const swpcStart = Date.now();
  try {
    const [scalesRes, kpRes] = await Promise.allSettled([
      fetch(PUBLIC_SWPC_SCALES_URL, { signal: AbortSignal.timeout(8_000) }).then((r) => (r.ok ? r.json() : null)),
      fetch(PUBLIC_SWPC_KP_URL, { signal: AbortSignal.timeout(8_000) }).then((r) => (r.ok ? r.json() : null)),
    ]);
    swpc = parseSwpcSpaceWeather(
      scalesRes.status === 'fulfilled' ? scalesRes.value : null,
      kpRes.status === 'fulfilled' ? kpRes.value : null,
    );
    sources.push({
      id: 'noaa-swpc',
      label: 'NOAA SWPC Geomagnetic',
      url: 'https://www.swpc.noaa.gov/',
      ok: true,
      fetchedAt: nowIso,
      latencyMs: Math.max(1, Date.now() - swpcStart),
      g: swpc.gNow,
    });
  } catch {
    sources.push({ id: 'noaa-swpc', label: 'NOAA SWPC Geomagnetic', url: 'https://www.swpc.noaa.gov/', ok: false, fetchedAt: nowIso, latencyMs: 0 });
  }

  // 2. Optional BYOK EIA-930 live hourly nuclear generation
  const eiaKey = getByokApiKey('eia');
  let eiaSnapshot: ReturnType<typeof parseEia930NuclearJson> = null;
  if (eiaKey) {
    const eiaStart = Date.now();
    try {
      const url = `https://api.eia.gov/v2/electricity/rto/fuel-type-data/data/?api_key=${encodeURIComponent(eiaKey)}&frequency=hourly&data[0]=value&facets[fueltype][]=NUC&sort[0][column]=period&sort[0][direction]=desc&length=30`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (resp.ok) {
        eiaSnapshot = parseEia930NuclearJson(await resp.json());
        sources.push({
          id: 'eia-930-byok',
          label: 'EIA-930 Nuclear (BYOK)',
          url: 'https://www.eia.gov/electricity/gridmonitor/',
          ok: Boolean(eiaSnapshot),
          fetchedAt: nowIso,
          latencyMs: Math.max(1, Date.now() - eiaStart),
          records: eiaSnapshot?.byRespondent.length ?? 0,
        });
      }
    } catch {
      sources.push({ id: 'eia-930-byok', label: 'EIA-930 Nuclear (BYOK)', url: 'https://www.eia.gov/electricity/gridmonitor/', ok: false, fetchedAt: nowIso, latencyMs: 0 });
    }
  }

  const eiaByCode = new Map((eiaSnapshot?.byRespondent ?? []).map((r) => [r.respondent, r.mw]));
  const regions: GridRegion[] = STANDALONE_GRID_REGIONS.map((cfg) => {
    const nucMw = eiaByCode.get(cfg.eiaCode) ?? null;
    const gScore = swpc.gNow >= 3 && cfg.gicExposure === 'high' ? 65 : swpc.gNow >= 2 && cfg.gicExposure !== 'low' ? 35 : 8;
    const band: GridImpactBand = gScore >= 60 ? 'elevated' : gScore >= 30 ? 'watch' : 'low';
    const drivers: string[] = [];
    if (swpc.gNow > 0) drivers.push(`NOAA G${swpc.gNow} geomagnetic (${cfg.gicExposure} GIC exposure)`);
    if (nucMw !== null) drivers.push(`EIA-930 nuclear output ${Math.round(nucMw).toLocaleString()} MW`);
    return {
      id: cfg.id,
      name: cfg.name,
      kind: 'iso',
      operator: cfg.name,
      interconnection: cfg.interconnection,
      states: cfg.states,
      centroid: cfg.centroid,
      status: swpc.gNow >= 3 ? 'watch' : 'normal',
      statusText: nucMw !== null
        ? `Nuclear gen ${Math.round(nucMw).toLocaleString()} MW (${eiaSnapshot?.period ?? 'latest'})`
        : 'Standalone SWPC telemetry (add free EIA key in Settings → AI & Keys for live MW)',
      statusUpdatedAt: nowIso,
      metrics: {
        demandMw: null,
        demandAt: eiaSnapshot?.period ?? null,
        forecastMw: null,
        peakForecastMw: null,
        capacityMw: null,
        netGenerationMw: nucMw,
        interchangeMw: null,
        prcMw: null,
        reservePct: null,
        demandVsForecastPct: null,
        demandHistory: [],
      },
      hazards: { alertCount: 0, categories: {}, topEvent: null },
      space: { gicExposure: cfg.gicExposure, gNow: swpc.gNow },
      impact: { score: gScore, band, drivers },
      dataSources: eiaSnapshot ? ['NOAA SWPC', 'EIA-930 (BYOK)'] : ['NOAA SWPC'],
    };
  });

  const alerts: GridAlert[] = [];
  if (swpc.gNow >= 1) {
    alerts.push({
      id: `swpc-g${swpc.gNow}-${nowIso.slice(0, 13)}`,
      source: 'NOAA SWPC',
      kind: 'space',
      level: swpc.gNow >= 4 ? 'emergency' : swpc.gNow >= 2 ? 'warning' : 'advisory',
      title: `Geomagnetic Storm G${swpc.gNow} (${swpc.gText})${swpc.kp !== null ? ` · Kp ${swpc.kp.toFixed(1)}` : ''}`,
      detail: 'Elevated geomagnetically induced currents (GIC) can stress high-voltage switchyard transformers at northern US nuclear plants (PJM, NYISO, ISO-NE, MISO).',
      regionIds: ['pjm', 'nyiso', 'isone', 'miso'],
      issuedAt: swpc.updatedAt ?? nowIso,
      expires: null,
      url: 'https://www.swpc.noaa.gov/',
    });
  }

  return {
    schemaVersion: 1,
    generatedAt: nowIso,
    summary: {
      overall: swpc.gNow >= 3 ? 'elevated' : swpc.gNow >= 1 ? 'watch' : 'normal',
      regionsAssessed: regions.length,
      regionsStressed: regions.filter((r) => r.impact.band !== 'low').length,
      alertCount: alerts.length,
      emergencyCount: alerts.filter((a) => a.level === 'emergency').length,
      weatherAlertCount: 0,
      weatherAlertTotal: 0,
      worstRegionId: regions[0]?.id ?? null,
      worstScore: Math.max(...regions.map((r) => r.impact.score)),
      gNow: swpc.gNow,
      gForecastMax: swpc.gNow,
      kp: swpc.kp,
      sourcesOk: sources.filter((s) => s.ok).length,
      sourcesTotal: sources.length,
    },
    regions,
    alerts,
    impacts: [],
    space: {
      current: { date: swpc.updatedAt, g: swpc.gNow, gText: swpc.gText, s: swpc.sNow, r: swpc.rNow, rMinorProb: null, rMajorProb: null },
      forecast: [],
      kp: swpc.kp,
      kpAt: swpc.kpAt,
      exposure: regions.map((r) => ({ regionId: r.id, exposure: r.space.gicExposure, points: r.impact.score })),
    },
    sources,
    statusLevels: ['normal', 'watch', 'advisory', 'conservative', 'eea1', 'eea2', 'eea3'],
    attribution: {
      notice: eiaSnapshot
        ? `Live NOAA SWPC space weather + BYOK EIA-930 nuclear generation (${eiaSnapshot.usTotalMw.toLocaleString()} MW US48 nuclear total at ${eiaSnapshot.period}).`
        : 'Live NOAA SWPC space weather. Add a free EIA API key in Settings → AI & Keys for live EIA-930 nuclear generation.',
      sources: [
        { id: 'noaa-swpc', name: 'NOAA SWPC', url: 'https://www.swpc.noaa.gov/' },
        ...(eiaSnapshot ? [{ id: 'eia-930', name: 'U.S. EIA-930 (BYOK)', url: 'https://www.eia.gov/electricity/gridmonitor/' }] : []),
      ],
    },
  };
}

/** Fetch the envelope through the credential-less on-demand bootstrap URL, falling back to live NOAA SWPC + optional BYOK EIA-930. */
export async function fetchGridAlerts(): Promise<GridAlertsEnvelope> {
  const result = await breaker.execute(async () => {
    try {
      const envelope = toGridAlertsEnvelope(await ensureHydrated('gridAlerts'));
      if (envelope.regions.length > 0) return envelope;
    } catch {
      /* fall through to standalone NOAA SWPC + BYOK EIA-930 */
    }
    return buildStandaloneGridAlerts();
  }, EMPTY_GRID_ALERTS, { shouldCache: (r) => r.regions.length > 0 });
  if (result.regions.length > 0) lastAccepted = result;
  return result;
}

/** Last accepted envelope, for the map layer and other same-tick readers. */
export function getCachedGridAlerts(): GridAlertsEnvelope | null {
  return lastAccepted;
}

export function __resetGridAlertsForTests(): void {
  lastAccepted = null;
}

// ─── Presentation helpers ────────────────────────────────────────────────────

export const GRID_STATUS_LABELS: Record<GridStatusLevel, string> = {
  normal: 'Normal',
  watch: 'Watch',
  advisory: 'Advisory',
  conservative: 'Conservative ops',
  eea1: 'EEA 1',
  eea2: 'EEA 2',
  eea3: 'EEA 3',
  unknown: 'No condition feed',
};

export const GRID_HAZARD_LABELS: Record<GridHazardCategory, string> = {
  winter: 'Winter / ice',
  tropical: 'Tropical',
  cold: 'Extreme cold',
  heat: 'Extreme heat',
  wind: 'High wind',
  storm: 'Severe storms',
  fire: 'Fire weather',
  flood: 'Flooding',
};

export const GRID_HAZARD_ORDER: GridHazardCategory[] = ['winter', 'cold', 'heat', 'tropical', 'wind', 'storm', 'fire', 'flood'];

export function gridBandColor(band: GridImpactBand): [number, number, number, number] {
  switch (band) {
    case 'critical': return [231, 76, 60, 235];
    case 'elevated': return [243, 156, 18, 225];
    case 'watch': return [241, 196, 15, 210];
    default: return [52, 152, 219, 170];
  }
}

export function gridBandCssVar(band: GridImpactBand): string {
  switch (band) {
    case 'critical': return 'var(--semantic-critical, #e74c3c)';
    case 'elevated': return 'var(--semantic-high, #f39c12)';
    case 'watch': return 'var(--semantic-elevated, #f1c40f)';
    default: return 'var(--semantic-info, #3498db)';
  }
}

export function formatMw(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(1)} GW`;
  return `${Math.round(value)} MW`;
}

export function formatRelativeAge(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const mins = Math.round((nowMs - t) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
