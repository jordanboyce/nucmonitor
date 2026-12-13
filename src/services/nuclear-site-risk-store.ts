/**
 * Live per-facility hazard state for the nuclear hub.
 *
 * data-loader feeds every hazard source in here as it refreshes; the
 * hazards panel, the facility directory and the map read the same computed
 * summaries, so a site never shows "Warning" in one place and "Normal" in
 * another. Recomputation is coalesced to one microtask because several feeds
 * land in the same tick on first load.
 */

import type { Earthquake } from '@/services/earthquakes';
import type { WeatherAlert } from '@/services/weather';
import type { RadiationObservation } from '@/services/radiation';
import type { MapFire } from '@/services/wildfires';
import type { InternetOutage, NaturalEvent } from '@/types';
import {
  correlateFacilityHazards,
  type FacilityHazardInputs,
  type FacilityHazardReport,
} from '@/services/nuclear-facility-hazards';
import { buildSiteRiskSummaries, type SiteRiskSummary } from '@/services/nuclear-site-risk';

export type HazardFeedKey = 'weather' | 'earthquakes' | 'naturalEvents' | 'fires' | 'radiation' | 'outages';
export type HazardFeedState = 'pending' | 'live' | 'empty' | 'sample';

export interface HazardFeedStatus {
  key: HazardFeedKey;
  label: string;
  state: HazardFeedState;
  count: number;
  updatedAt: Date | null;
}

export interface HazardFeedMeta {
  sample?: boolean;
}

export interface SiteRiskSnapshot {
  reports: FacilityHazardReport[];
  summaries: SiteRiskSummary[];
  byId: Map<string, SiteRiskSummary>;
  /** True once at least one hazard feed has landed. */
  ready: boolean;
  computedAt: Date | null;
  /** Per-feed ingestion telemetry so panels can display live source provenance. */
  feedStatus: Record<HazardFeedKey, HazardFeedStatus>;
}

type Listener = (snapshot: SiteRiskSnapshot) => void;

const FEED_LABELS: Record<HazardFeedKey, string> = {
  weather: 'NWS',
  earthquakes: 'USGS',
  naturalEvents: 'EONET',
  fires: 'FIRMS',
  radiation: 'RadNet',
  outages: 'Outages',
};

function makeInitialFeedStatus(): Record<HazardFeedKey, HazardFeedStatus> {
  return {
    weather: { key: 'weather', label: FEED_LABELS.weather, state: 'pending', count: 0, updatedAt: null },
    earthquakes: { key: 'earthquakes', label: FEED_LABELS.earthquakes, state: 'pending', count: 0, updatedAt: null },
    naturalEvents: { key: 'naturalEvents', label: FEED_LABELS.naturalEvents, state: 'pending', count: 0, updatedAt: null },
    fires: { key: 'fires', label: FEED_LABELS.fires, state: 'pending', count: 0, updatedAt: null },
    radiation: { key: 'radiation', label: FEED_LABELS.radiation, state: 'pending', count: 0, updatedAt: null },
    outages: { key: 'outages', label: FEED_LABELS.outages, state: 'pending', count: 0, updatedAt: null },
  };
}

const inputs: FacilityHazardInputs = {};
const feedStatus: Record<HazardFeedKey, HazardFeedStatus> = makeInitialFeedStatus();
const listeners = new Set<Listener>();
let snapshot: SiteRiskSnapshot = {
  reports: [],
  summaries: buildSiteRiskSummaries([]),
  byId: new Map(),
  ready: false,
  computedAt: null,
  feedStatus: cloneFeedStatus(),
};
snapshot.byId = new Map(snapshot.summaries.map((s) => [s.facility.id, s]));
let scheduled = false;

function cloneFeedStatus(): Record<HazardFeedKey, HazardFeedStatus> {
  return {
    weather: { ...feedStatus.weather },
    earthquakes: { ...feedStatus.earthquakes },
    naturalEvents: { ...feedStatus.naturalEvents },
    fires: { ...feedStatus.fires },
    radiation: { ...feedStatus.radiation },
    outages: { ...feedStatus.outages },
  };
}

function recordFeed(key: HazardFeedKey, count: number, meta?: HazardFeedMeta): void {
  feedStatus[key] = {
    key,
    label: FEED_LABELS[key],
    state: meta?.sample ? 'sample' : count > 0 ? 'live' : 'empty',
    count,
    updatedAt: new Date(),
  };
}

function recompute(): void {
  scheduled = false;
  const now = new Date();
  const reports = correlateFacilityHazards({ ...inputs, now });
  const summaries = buildSiteRiskSummaries(reports);
  snapshot = {
    reports,
    summaries,
    byId: new Map(summaries.map((s) => [s.facility.id, s])),
    ready: true,
    computedAt: now,
    feedStatus: cloneFeedStatus(),
  };
  for (const listener of listeners) {
    try {
      listener(snapshot);
    } catch (err) {
      console.error('[nuclear-site-risk] listener failed', err);
    }
  }
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  if (typeof queueMicrotask === 'function') queueMicrotask(recompute);
  else recompute();
}

export const nuclearSiteRiskStore = {
  setEarthquakes(value: Earthquake[], meta?: HazardFeedMeta): void {
    inputs.earthquakes = value;
    recordFeed('earthquakes', value.length, meta);
    schedule();
  },
  setWeatherAlerts(value: WeatherAlert[], meta?: HazardFeedMeta): void {
    inputs.weatherAlerts = value;
    recordFeed('weather', value.length, meta);
    schedule();
  },
  setFires(value: MapFire[], meta?: HazardFeedMeta): void {
    inputs.fires = value;
    recordFeed('fires', value.length, meta);
    schedule();
  },
  setRadiation(value: RadiationObservation[], meta?: HazardFeedMeta): void {
    inputs.radiation = value;
    recordFeed('radiation', value.length, meta);
    schedule();
  },
  setNaturalEvents(value: NaturalEvent[], meta?: HazardFeedMeta): void {
    inputs.naturalEvents = value;
    recordFeed('naturalEvents', value.length, meta);
    schedule();
  },
  setOutages(value: InternetOutage[], meta?: HazardFeedMeta): void {
    inputs.outages = value;
    recordFeed('outages', value.length, meta);
    schedule();
  },
  getSnapshot(): SiteRiskSnapshot { return snapshot; },
  /** Subscribe to recomputations; returns an unsubscribe function. */
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
