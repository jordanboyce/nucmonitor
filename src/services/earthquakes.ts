import { getRpcBaseUrl } from '@/services/rpc-client';
import type { Earthquake as ProtoEarthquake, ListEarthquakesResponse } from '@/generated/client/worldmonitor/seismology/v1/service_client';
import { createCircuitBreaker } from '@/utils/circuit-breaker';
import { getHydratedData } from '@/services/bootstrap';
import { SeismologyServiceClient } from '@/services/generated-rpc-clients';
import {
  PUBLIC_USGS_EARTHQUAKES_URL,
  parseUsgsEarthquakesGeoJson,
} from '../../shared/public-federal-hazards';

// Proto Earthquake.source / .category (fields 12 / 13) carry USGS vs NRCan
// attribution. Keep the union so dashboard/MCP can narrow 'usgs' | 'nrcan'.
export type Earthquake = ProtoEarthquake & {
  source?: 'usgs' | 'nrcan' | string;
  category?: string;
};

const client = new SeismologyServiceClient(getRpcBaseUrl(), { fetch: (...args) => globalThis.fetch(...args) });
// Shorter than the 10-minute natural poll, so every poll asks the server. A
// longer TTL answered polls from the client cache and, once stale, showed the
// old list while refreshing in the background: a new quake appeared one poll
// late, up to two hours after USGS published it.
const breaker = createCircuitBreaker<ListEarthquakesResponse>({ name: 'Seismology', cacheTtlMs: 5 * 60 * 1000, persistCache: true });

const emptyFallback: ListEarthquakesResponse = { earthquakes: [] };
// The poll waits for a stale refresh, so a stalled request would hold back
// the whole natural-events load. At the deadline the saved list is returned.
const EARTHQUAKE_REQUEST_TIMEOUT_MS = 10_000;

async function fetchDirectUsgsEarthquakes(): Promise<ListEarthquakesResponse> {
  const resp = await fetch(PUBLIC_USGS_EARTHQUAKES_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(EARTHQUAKE_REQUEST_TIMEOUT_MS),
  });
  if (!resp.ok) throw new Error(`Direct USGS earthquakes fetch failed: ${resp.status}`);
  const raw = await resp.json();
  return { earthquakes: parseUsgsEarthquakesGeoJson(raw) as unknown as ProtoEarthquake[] };
}

export async function fetchEarthquakes(): Promise<Earthquake[]> {
  const hydrated = getHydratedData('earthquakes') as ListEarthquakesResponse | undefined;
  if (hydrated?.earthquakes?.length) {
    breaker.recordSuccess(hydrated);
    return hydrated.earthquakes as Earthquake[];
  }

  const response = await breaker.execute(async () => {
    try {
      const rpc = await client.listEarthquakes(
        { minMagnitude: 0, start: 0, end: 0, pageSize: 0, cursor: '' },
        { signal: AbortSignal.timeout(EARTHQUAKE_REQUEST_TIMEOUT_MS) },
      );
      if (rpc.earthquakes.length > 0) return rpc;
    } catch {
      // Standalone Vercel deployments without Railway/Redis fall back directly
      // to the public CORS-enabled USGS earthquake feed below.
    }
    return fetchDirectUsgsEarthquakes();
  }, emptyFallback, { shouldCache: (r) => r.earthquakes.length > 0, staleRefreshMode: 'await' });
  return response.earthquakes as Earthquake[];
}
