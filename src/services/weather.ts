import { bootstrapReadPath, SHARED_READ_CREDENTIALS } from '@/config/access-mode';
import { createCircuitBreaker, getCSSColor } from '@/utils';
import { getHydratedData } from '@/services/bootstrap';
import { toApiUrl } from '@/services/runtime';
import {
  PUBLIC_NWS_ALERTS_URL,
  parseNwsAlertsGeoJson,
} from '../../shared/public-federal-hazards';

export interface WeatherAlert {
  id: string;
  event: string;
  severity: 'Extreme' | 'Severe' | 'Moderate' | 'Minor' | 'Unknown';
  headline: string;
  description: string;
  areaDesc: string;
  onset: Date;
  expires: Date;
  coordinates: [number, number][];
  centroid?: [number, number];
  countryCode?: string;
  source?: string;
  geometryPrecision?: 'polygon' | 'point' | 'country';
  productKind?: string;
  issuedBy?: string;
  wind?: string;
  visibility?: string;
  seaState?: string;
  sourceUrl?: string;
}

interface BootstrapAlert {
  id: string;
  event: string;
  severity: string;
  headline: string;
  description: string;
  areaDesc: string;
  onset: string;
  expires: string;
  coordinates: [number, number][];
  centroid?: [number, number];
  countryCode?: string;
  source?: string;
  geometryPrecision?: 'polygon' | 'point' | 'country';
}

const breaker = createCircuitBreaker<WeatherAlert[]>({ name: 'NWS + ECCC + WMO SWIC Weather', cacheTtlMs: 30 * 60 * 1000, persistCache: true });

/** Exported for the embed loader, which receives this wire shape from the
 *  composed map-frame endpoint rather than from this module's own fetch. */
export function mapAlert(a: BootstrapAlert): WeatherAlert {
  return {
    id: a.id,
    event: a.event,
    severity: a.severity as WeatherAlert['severity'],
    headline: a.headline,
    description: a.description,
    areaDesc: a.areaDesc,
    onset: new Date(a.onset),
    expires: new Date(a.expires),
    coordinates: a.coordinates,
    centroid: a.centroid,
    countryCode: a.countryCode,
    source: a.source,
    geometryPrecision: a.geometryPrecision,
  };
}

async function fetchDirectNwsAlerts(): Promise<WeatherAlert[]> {
  const resp = await fetch(PUBLIC_NWS_ALERTS_URL, {
    headers: { Accept: 'application/geo+json, application/json' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!resp.ok) throw new Error(`Direct NWS alerts fetch failed: ${resp.status}`);
  const raw = await resp.json();
  return parseNwsAlertsGeoJson(raw);
}

async function fetchBootstrapWeatherAlerts(): Promise<WeatherAlert[] | null> {
  try {
    // `&public=1` + credentials:'omit' is the CDN-shielded read (#5386). The
    // bare `?keys=weatherAlerts` URL still answers anonymously but is no-store,
    // because it is also the URL credentialed callers use and a cached entry
    // there would answer an invalid key with this anonymous 200. The map embed
    // has no tier hydration, so this fetch — not getHydratedData — is its
    // primary path and the one that needs the cache entry.
    // The literal matches getHydratedData('weatherAlerts') above and is pinned by
    // tests/weather-public-bootstrap-url.test.mts. Deliberately NOT imported from
    // shared/bootstrap-tier-keys.js: this module is in the embed bundle, and that
    // import would pull the whole 127-entry registry in for one 13-char string.
    const resp = await fetch(
      toApiUrl(bootstrapReadPath('keys=weatherAlerts')),
      { credentials: SHARED_READ_CREDENTIALS, signal: AbortSignal.timeout(8000) },
    );
    if (!resp.ok) return null;
    const json = await resp.json() as { data?: { weatherAlerts?: { alerts?: BootstrapAlert[] } } };
    const alerts = json.data?.weatherAlerts?.alerts;
    return alerts?.length ? alerts.map(mapAlert) : null;
  } catch {
    return null;
  }
}

export async function fetchWeatherAlerts(): Promise<WeatherAlert[]> {
  return breaker.execute(async () => {
    const hydrated = getHydratedData('weatherAlerts') as { alerts?: BootstrapAlert[] } | undefined;
    if (hydrated?.alerts?.length) {
      return hydrated.alerts.map(mapAlert);
    }

    const fromBootstrap = await fetchBootstrapWeatherAlerts();
    if (fromBootstrap?.length) return fromBootstrap;

    // Standalone Vercel deployments without Railway/Redis fall back directly
    // to the public CORS-enabled National Weather Service API.
    return fetchDirectNwsAlerts();
  }, []);
}

export function getWeatherStatus(): string {
  return breaker.getStatus();
}

export function getSeverityColor(severity: WeatherAlert['severity']): string {
  switch (severity) {
    case 'Extreme': return getCSSColor('--semantic-critical');
    case 'Severe': return getCSSColor('--semantic-high');
    case 'Moderate': return getCSSColor('--semantic-elevated');
    case 'Minor': return getCSSColor('--semantic-elevated');
    default: return getCSSColor('--text-dim');
  }
}
