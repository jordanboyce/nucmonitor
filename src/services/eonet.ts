import type { NaturalEvent, NaturalEventCategory } from '@/types';
import { getRpcBaseUrl } from '@/services/rpc-client';
import { NATURAL_EVENT_CATEGORIES } from '@/types';
import type { ListNaturalEventsResponse } from '@/generated/client/worldmonitor/natural/v1/service_client';
import { createCircuitBreaker } from '@/utils/circuit-breaker';
import { getHydratedData } from '@/services/bootstrap';
import { NaturalServiceClient } from '@/services/generated-rpc-clients';
import {
  PUBLIC_EONET_EVENTS_URL,
  PUBLIC_NHC_STORMS_URL,
  parseEonetEventsJson,
  parseNhcCurrentStormsJson,
} from '../../shared/public-federal-hazards';

const CATEGORY_ICONS: Record<NaturalEventCategory, string> = {
  severeStorms: '🌀',
  wildfires: '🔥',
  volcanoes: '🌋',
  earthquakes: '🔴',
  floods: '🌊',
  landslides: '⛰️',
  drought: '☀️',
  dustHaze: '🌫️',
  snow: '❄️',
  tempExtremes: '🌡️',
  seaLakeIce: '🧊',
  waterColor: '🦠',
  manmade: '⚠️',
};

export function getNaturalEventIcon(category: NaturalEventCategory): string {
  return CATEGORY_ICONS[category] || '⚠️';
}

function normalizeNaturalCategory(category: string | undefined): NaturalEventCategory {
  if (!category) return 'manmade';
  return NATURAL_EVENT_CATEGORIES.has(category as NaturalEventCategory)
    ? (category as NaturalEventCategory)
    : 'manmade';
}

const client = new NaturalServiceClient(getRpcBaseUrl(), { fetch: (...args) => globalThis.fetch(...args) });
const breaker = createCircuitBreaker<ListNaturalEventsResponse>({ name: 'NaturalEvents', cacheTtlMs: 30 * 60 * 1000, persistCache: true });

const emptyFallback: ListNaturalEventsResponse = { events: [], fetchedAt: 0, dataAvailable: false };

/** Exported for the embed loader, which receives this wire shape from the
 *  composed map-frame endpoint rather than from this module's own fetch. */
type NaturalMapEvent = Pick<ListNaturalEventsResponse['events'][number], 'id' | 'title' | 'category' | 'categoryTitle' | 'lat' | 'lon' | 'date' | 'closed'>
  & Partial<ListNaturalEventsResponse['events'][number]>;

export function toNaturalEvent(e: NaturalMapEvent): NaturalEvent {
  return {
    id: e.id,
    title: e.title,
    description: e.description || undefined,
    category: normalizeNaturalCategory(e.category),
    categoryTitle: e.categoryTitle,
    lat: e.lat,
    lon: e.lon,
    date: new Date(e.date),
    magnitude: e.magnitude ?? undefined,
    magnitudeUnit: e.magnitudeUnit ?? undefined,
    sourceUrl: e.sourceUrl || undefined,
    sourceName: e.sourceName || undefined,
    closed: e.closed,
    stormId: e.stormId || undefined,
    stormName: e.stormName || undefined,
    basin: e.basin || undefined,
    stormCategory: e.stormCategory ?? undefined,
    classification: e.classification || undefined,
    windKt: e.windKt ?? undefined,
    pressureMb: e.pressureMb ?? undefined,
    movementDir: e.movementDir ?? undefined,
    movementSpeedKt: e.movementSpeedKt ?? undefined,
    forecastTrack: e.forecastTrack?.length ? e.forecastTrack : undefined,
    conePolygon: e.conePolygon?.length
      ? e.conePolygon.map(ring => ring.points.map(p => [p.lon, p.lat]))
      : undefined,
    pastTrack: e.pastTrack?.length ? e.pastTrack : undefined,
    canonicalId: e.canonicalId || undefined,
    matchingConfidence: e.matchingConfidence || undefined,
    canonicalAliases: e.canonicalAliases?.length ? e.canonicalAliases : undefined,
    windAveragingPeriodMinutes: e.windAveragingPeriodMinutes ?? undefined,
    agencyObservations: e.agencyObservations?.length ? e.agencyObservations : undefined,
  };
}

async function fetchDirectEonetEvents(): Promise<ListNaturalEventsResponse> {
  const [eonetRes, nhcRes] = await Promise.allSettled([
    fetch(PUBLIC_EONET_EVENTS_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    }).then(async (r) => {
      if (!r.ok) throw new Error(`Direct NASA EONET fetch failed: ${r.status}`);
      return parseEonetEventsJson(await r.json());
    }),
    fetch(PUBLIC_NHC_STORMS_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    }).then(async (r) => (r.ok ? parseNhcCurrentStormsJson(await r.json()) : [])),
  ]);
  const eonetEvents = eonetRes.status === 'fulfilled' ? eonetRes.value : [];
  const nhcEvents = nhcRes.status === 'fulfilled' ? nhcRes.value : [];
  if (eonetRes.status === 'rejected' && nhcEvents.length === 0) {
    throw eonetRes.reason;
  }
  const parsed = [...nhcEvents, ...eonetEvents];
  return {
    events: parsed.map((e) => ({
      id: e.id,
      title: e.title,
      description: e.description ?? '',
      category: e.category,
      categoryTitle: e.categoryTitle,
      lat: e.lat,
      lon: e.lon,
      date: e.date.getTime(),
      magnitude: e.magnitude ?? 0,
      magnitudeUnit: e.magnitudeUnit ?? '',
      sourceUrl: e.sourceUrl ?? '',
      sourceName: e.sourceName ?? 'NASA EONET',
      closed: e.closed,
      stormId: '',
      stormName: '',
      basin: '',
      stormCategory: 0,
      classification: '',
      windKt: 0,
      pressureMb: 0,
      movementDir: '',
      movementSpeedKt: 0,
      forecastTrack: [],
      conePolygon: [],
      pastTrack: [],
      canonicalId: '',
      matchingConfidence: '',
      canonicalAliases: [],
      windAveragingPeriodMinutes: 0,
      agencyObservations: [],
    })) as unknown as ListNaturalEventsResponse['events'],
    fetchedAt: Date.now(),
    dataAvailable: parsed.length > 0,
  };
}

export async function fetchNaturalEvents(_days = 30): Promise<NaturalEvent[]> {
  const hydrated = getHydratedData('naturalEvents') as ListNaturalEventsResponse | undefined;
  if (hydrated?.events?.length) {
    breaker.recordSuccess(hydrated);
    return hydrated.events.map(toNaturalEvent);
  }

  const response = await breaker.execute(async () => {
    try {
      const rpc = await client.listNaturalEvents({ days: 30 });
      if (rpc.events.length > 0) return rpc;
    } catch {
      // Standalone Vercel deployments without Railway/Redis fall back directly
      // to the public CORS-enabled NASA EONET v3 API below.
    }
    return fetchDirectEonetEvents();
  }, emptyFallback, { shouldCache: (r) => r.events.length > 0 });

  return (response.events || []).map(toNaturalEvent);
}
