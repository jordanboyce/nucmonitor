import { getRpcBaseUrl } from '@/services/rpc-client';
import type { FireDetection, FireConfidence, ListFireDetectionsResponse } from '@/generated/client/worldmonitor/wildfire/v1/service_client';
import { createCircuitBreaker } from '@/utils/circuit-breaker';
import { getHydratedData } from '@/services/bootstrap';
import { WildfireServiceClient } from '@/services/generated-rpc-clients';
import { resolveFireDetectionTotalCount } from './payload';
import { getByokApiKey } from '@/services/byok-keys';
import { parseNasaFirmsCsv } from '../../../shared/public-federal-hazards';

export type { FireDetection };
export { resolveFireDetectionTotalCount } from './payload';

// -- Types --

export interface FireRegionStats {
  region: string;
  fires: FireDetection[];
  fireCount: number;
  totalFrp: number;
  highIntensityCount: number;
  possibleExplosionCount: number;
}

export interface FetchResult {
  regions: Record<string, FireDetection[]>;
  totalCount: number;
  skipped?: boolean;
  reason?: string;
}

export interface MapFire {
  lat: number;
  lon: number;
  brightness: number;
  frp: number;
  confidence: number;
  region: string;
  acq_date: string;
  daynight: string;
}

// -- Client --

const client = new WildfireServiceClient(getRpcBaseUrl(), { fetch: (...args) => globalThis.fetch(...args) });
const breaker = createCircuitBreaker<ListFireDetectionsResponse>({ name: 'Wildfires', cacheTtlMs: 30 * 60 * 1000, persistCache: true });

const emptyFallback: ListFireDetectionsResponse = { fireDetections: [], fetchedAt: 0, dataAvailable: false };

async function fetchDirectByokNasaFirms(): Promise<ListFireDetectionsResponse | null> {
  const mapKey = getByokApiKey('nasaFirms');
  if (!mapKey) return null;
  try {
    const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(mapKey)}/VIIRS_SNPP_NRT/-125,24,-66,50/1`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!resp.ok) return null;
    const csv = await resp.text();
    if (/invalid\s+map_key/i.test(csv)) return null;
    const parsed = parseNasaFirmsCsv(csv, 400);
    if (!parsed.length) return null;
    const nowMs = Date.now();
    return {
      fireDetections: parsed.map((f, idx) => ({
        id: `byok-firms-${idx}`,
        location: { latitude: f.lat, longitude: f.lon },
        brightness: f.brightness,
        frp: f.frp,
        confidence: f.confidence === 'high'
          ? 'FIRE_CONFIDENCE_HIGH'
          : f.confidence === 'low'
            ? 'FIRE_CONFIDENCE_LOW'
            : 'FIRE_CONFIDENCE_NOMINAL',
        region: 'Continental US (BYOK FIRMS)',
        detectedAt: Date.parse(`${f.acqDate}T12:00:00Z`) || nowMs,
        dayNight: f.daynight,
        satellite: 'VIIRS-SNPP',
        possibleExplosion: false,
        source: 'NASA FIRMS (BYOK)',
        kind: 'satellite_hotspot',
        emergency: false,
        agencyFireId: '',
        agencyCode: '',
        fireSize: 0,
      })),
      fetchedAt: nowMs,
      dataAvailable: true,
    };
  } catch {
    return null;
  }
}

// -- Public API --

export async function fetchAllFires(_days?: number): Promise<FetchResult> {
  const hydrated = getHydratedData('wildfires') as ListFireDetectionsResponse | undefined;
  let response: ListFireDetectionsResponse;
  if (hydrated?.fireDetections?.length) {
    breaker.recordSuccess(hydrated);
    response = hydrated;
  } else {
    response = await breaker.execute(async () => {
      try {
        const rpc = await client.listFireDetections(
          { start: 0, end: 0, pageSize: 0, cursor: '', neLat: 0, neLon: 0, swLat: 0, swLon: 0 },
          { signal: AbortSignal.timeout(20_000) },
        );
        if (rpc.fireDetections.length > 0) return rpc;
      } catch {
        /* fall through to BYOK NASA FIRMS */
      }
      return (await fetchDirectByokNasaFirms()) ?? emptyFallback;
    }, emptyFallback, { shouldCache: (r) => r.fireDetections.length > 0 });
  }
  const detections = response.fireDetections;

  if (detections.length === 0) {
    return { regions: {}, totalCount: 0, skipped: true, reason: 'no_data' };
  }

  const regions: Record<string, FireDetection[]> = {};
  for (const d of detections) {
    const r = d.region || 'Unknown';
    (regions[r] ??= []).push(d);
  }

  return { regions, totalCount: resolveFireDetectionTotalCount(response) };
}

export function computeRegionStats(regions: Record<string, FireDetection[]>): FireRegionStats[] {
  const stats: FireRegionStats[] = [];

  for (const [region, fires] of Object.entries(regions)) {
    const highIntensity = fires.filter(
      f => f.brightness > 360 && f.confidence === 'FIRE_CONFIDENCE_HIGH',
    );
    const possibleExplosions = fires.filter(f => f.possibleExplosion);
    stats.push({
      region,
      fires,
      fireCount: fires.length,
      totalFrp: fires.reduce((sum, f) => sum + (f.frp || 0), 0),
      highIntensityCount: highIntensity.length,
      possibleExplosionCount: possibleExplosions.length,
    });
  }

  return stats.sort((a, b) => b.fireCount - a.fireCount);
}

export function flattenFires(regions: Record<string, FireDetection[]>): FireDetection[] {
  const all: FireDetection[] = [];
  for (const fires of Object.values(regions)) {
    for (const f of fires) {
      all.push(f);
    }
  }
  return all;
}

export function toMapFires(fires: Pick<FireDetection, 'location' | 'brightness' | 'frp' | 'confidence' | 'region' | 'detectedAt' | 'dayNight'>[]): MapFire[] {
  return fires.map(f => ({
    lat: f.location?.latitude ?? 0,
    lon: f.location?.longitude ?? 0,
    brightness: f.brightness,
    frp: f.frp,
    confidence: confidenceToNumber(f.confidence),
    region: f.region,
    acq_date: new Date(f.detectedAt).toISOString().slice(0, 10),
    daynight: f.dayNight,
  }));
}

function confidenceToNumber(c: FireConfidence): number {
  switch (c) {
    case 'FIRE_CONFIDENCE_HIGH': return 95;
    case 'FIRE_CONFIDENCE_NOMINAL': return 50;
    case 'FIRE_CONFIDENCE_LOW': return 20;
    default: return 0;
  }
}
