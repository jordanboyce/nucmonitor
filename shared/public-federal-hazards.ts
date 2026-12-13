/**
 * Pure parsers and public federal endpoint constants for zero-key US all-hazards
 * fallback reads (NWS Active Alerts, USGS Earthquakes, NASA EONET).
 *
 * Used when the dashboard runs on a standalone Vercel deployment without the
 * Railway seed workers / Upstash Redis populating bootstrap caches. Every
 * upstream here is an official, public, CORS-enabled US government JSON feed.
 */

export const PUBLIC_NWS_ALERTS_URL =
  'https://api.weather.gov/alerts/active?status=actual&message_type=alert,update&severity=Extreme,Severe,Moderate';

export const PUBLIC_USGS_EARTHQUAKES_URL =
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson';

export const PUBLIC_EONET_EVENTS_URL =
  'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30';

export interface ParsedNwsAlert {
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
  countryCode: string;
  source: string;
  geometryPrecision?: 'polygon' | 'point';
  issuedBy?: string;
  sourceUrl?: string;
}

export interface ParsedUsgsEarthquake {
  id: string;
  place: string;
  magnitude: number;
  depthKm: number;
  location: { latitude: number; longitude: number };
  occurredAt: number;
  sourceUrl: string;
  source: 'usgs';
}

export interface ParsedEonetEvent {
  id: string;
  title: string;
  description?: string;
  category: string;
  categoryTitle: string;
  lat: number;
  lon: number;
  date: Date;
  magnitude?: number;
  magnitudeUnit?: string;
  sourceUrl?: string;
  sourceName?: string;
  closed: boolean;
}

const VALID_NWS_SEVERITIES = new Set(['Extreme', 'Severe', 'Moderate', 'Minor', 'Unknown']);

function toFinitePair(raw: unknown): [number, number] | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const lon = Number(raw[0]);
  const lat = Number(raw[1]);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return [lon, lat];
}

function ringCentroid(ring: [number, number][]): [number, number] | undefined {
  if (!ring.length) return undefined;
  let sumLon = 0;
  let sumLat = 0;
  for (const [lon, lat] of ring) {
    sumLon += lon;
    sumLat += lat;
  }
  return [sumLon / ring.length, sumLat / ring.length];
}

function extractGeometry(geometry: unknown): {
  coordinates: [number, number][];
  centroid?: [number, number];
  precision?: 'polygon' | 'point';
} {
  if (!geometry || typeof geometry !== 'object') return { coordinates: [] };
  const g = geometry as { type?: unknown; coordinates?: unknown };
  if (g.type === 'Polygon' && Array.isArray(g.coordinates) && Array.isArray(g.coordinates[0])) {
    const ring = (g.coordinates[0] as unknown[]).map(toFinitePair).filter((p): p is [number, number] => p !== null);
    if (ring.length >= 3) {
      return { coordinates: ring, centroid: ringCentroid(ring), precision: 'polygon' };
    }
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
    let largest: [number, number][] = [];
    for (const poly of g.coordinates as unknown[]) {
      if (!Array.isArray(poly) || !Array.isArray(poly[0])) continue;
      const ring = (poly[0] as unknown[]).map(toFinitePair).filter((p): p is [number, number] => p !== null);
      if (ring.length > largest.length) largest = ring;
    }
    if (largest.length >= 3) {
      return { coordinates: largest, centroid: ringCentroid(largest), precision: 'polygon' };
    }
  }
  if (g.type === 'Point') {
    const pair = toFinitePair(g.coordinates);
    if (pair) return { coordinates: [pair], centroid: pair, precision: 'point' };
  }
  return { coordinates: [] };
}

function parseDateSafe(value: unknown, fallbackMs: number): Date {
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return new Date(ms);
  }
  return new Date(fallbackMs);
}

/**
 * Parse a GeoJSON FeatureCollection from `https://api.weather.gov/alerts/active`.
 * Filters out expired alerts and alerts without usable geometry so every alert
 * can be plotted on the map and correlated against facility EPZ rings.
 */
export function parseNwsAlertsGeoJson(raw: unknown, nowMs = Date.now()): ParsedNwsAlert[] {
  if (!raw || typeof raw !== 'object') return [];
  const features = (raw as { features?: unknown }).features;
  if (!Array.isArray(features)) return [];

  const out: ParsedNwsAlert[] = [];
  const seen = new Set<string>();

  for (const feat of features) {
    if (!feat || typeof feat !== 'object') continue;
    const f = feat as { id?: unknown; geometry?: unknown; properties?: Record<string, unknown> };
    const props = f.properties;
    if (!props || typeof props !== 'object') continue;

    const id = String(props.id ?? f.id ?? '').trim();
    const event = String(props.event ?? '').trim();
    if (!id || !event || seen.has(id)) continue;

    const { coordinates, centroid, precision } = extractGeometry(f.geometry);
    if (!centroid) continue;

    const expires = parseDateSafe(props.expires ?? props.ends, nowMs + 6 * 3_600_000);
    if (expires.getTime() < nowMs - 15 * 60_000) continue;

    const onset = parseDateSafe(props.onset ?? props.effective ?? props.sent, nowMs);
    const rawSeverity = String(props.severity ?? 'Unknown');
    const severity = (VALID_NWS_SEVERITIES.has(rawSeverity) ? rawSeverity : 'Unknown') as ParsedNwsAlert['severity'];

    seen.add(id);
    out.push({
      id,
      event,
      severity,
      headline: String(props.headline ?? event).trim(),
      description: String(props.description ?? '').trim().slice(0, 1200),
      areaDesc: String(props.areaDesc ?? '').trim(),
      onset,
      expires,
      coordinates,
      centroid,
      countryCode: 'US',
      source: 'NWS',
      geometryPrecision: precision,
      issuedBy: typeof props.senderName === 'string' && props.senderName.trim() ? props.senderName.trim() : 'NWS',
      sourceUrl: typeof f.id === 'string' && /^https?:\/\//i.test(f.id) ? f.id : 'https://alerts.weather.gov/',
    });
  }

  return out;
}

/**
 * Parse a USGS GeoJSON feed (`earthquake.usgs.gov/earthquakes/feed/v1.0/summary/*.geojson`).
 */
export function parseUsgsEarthquakesGeoJson(raw: unknown): ParsedUsgsEarthquake[] {
  if (!raw || typeof raw !== 'object') return [];
  const features = (raw as { features?: unknown }).features;
  if (!Array.isArray(features)) return [];

  const out: ParsedUsgsEarthquake[] = [];
  for (const feat of features) {
    if (!feat || typeof feat !== 'object') continue;
    const f = feat as {
      id?: unknown;
      properties?: Record<string, unknown>;
      geometry?: { coordinates?: unknown };
    };
    const props = f.properties;
    const coords = f.geometry?.coordinates;
    if (!props || !Array.isArray(coords) || coords.length < 2) continue;

    const lon = Number(coords[0]);
    const lat = Number(coords[1]);
    const depthKm = coords[2] !== null && coords[2] !== undefined && Number.isFinite(Number(coords[2])) ? Number(coords[2]) : 0;
    const rawMag = props.mag;
    const magnitude = rawMag !== null && rawMag !== undefined && rawMag !== '' ? Number(rawMag) : Number.NaN;
    const rawTime = props.time;
    const occurredAt = rawTime !== null && rawTime !== undefined && rawTime !== '' ? Number(rawTime) : Number.NaN;
    const id = String(f.id ?? '').trim();
    if (!id || !Number.isFinite(lon) || !Number.isFinite(lat) || !Number.isFinite(magnitude) || !Number.isFinite(occurredAt)) {
      continue;
    }

    out.push({
      id: `usgs-${id}`,
      place: String(props.place ?? 'Unknown location').trim(),
      magnitude,
      depthKm,
      location: { latitude: lat, longitude: lon },
      occurredAt,
      sourceUrl: typeof props.url === 'string' && /^https?:\/\//i.test(props.url)
        ? props.url
        : `https://earthquake.usgs.gov/earthquakes/eventpage/${encodeURIComponent(id)}`,
      source: 'usgs',
    });
  }

  return out;
}

/**
 * Parse NASA EONET v3 open events (`eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30`).
 */
export function parseEonetEventsJson(raw: unknown): ParsedEonetEvent[] {
  if (!raw || typeof raw !== 'object') return [];
  const events = (raw as { events?: unknown }).events;
  if (!Array.isArray(events)) return [];

  const out: ParsedEonetEvent[] = [];
  for (const item of events) {
    if (!item || typeof item !== 'object') continue;
    const ev = item as {
      id?: unknown;
      title?: unknown;
      description?: unknown;
      closed?: unknown;
      categories?: Array<{ id?: unknown; title?: unknown }>;
      sources?: Array<{ id?: unknown; url?: unknown }>;
      geometry?: Array<{
        date?: unknown;
        type?: unknown;
        coordinates?: unknown;
        magnitudeValue?: unknown;
        magnitudeUnit?: unknown;
      }>;
    };
    const id = String(ev.id ?? '').trim();
    const title = String(ev.title ?? '').trim();
    if (!id || !title || !Array.isArray(ev.geometry) || ev.geometry.length === 0) continue;

    // Pick the most recent geometry entry with valid coordinates.
    const sortedGeo = [...ev.geometry].sort((a, b) => Date.parse(String(b.date ?? '')) - Date.parse(String(a.date ?? '')));
    let pair: [number, number] | null = null;
    let chosen: (typeof sortedGeo)[number] | undefined;
    for (const g of sortedGeo) {
      if (g.type === 'Point') {
        pair = toFinitePair(g.coordinates);
      } else if (g.type === 'Polygon' && Array.isArray(g.coordinates) && Array.isArray(g.coordinates[0])) {
        const ring = (g.coordinates[0] as unknown[]).map(toFinitePair).filter((p): p is [number, number] => p !== null);
        pair = ringCentroid(ring) ?? null;
      }
      if (pair) {
        chosen = g;
        break;
      }
    }
    if (!pair || !chosen) continue;

    const cat = ev.categories?.[0];
    const src = ev.sources?.[0];
    const mag = Number(chosen.magnitudeValue);

    out.push({
      id,
      title,
      description: typeof ev.description === 'string' && ev.description.trim() ? ev.description.trim() : undefined,
      category: String(cat?.id ?? 'manmade'),
      categoryTitle: String(cat?.title ?? 'Natural Event'),
      lon: pair[0],
      lat: pair[1],
      date: parseDateSafe(chosen.date, Date.now()),
      magnitude: Number.isFinite(mag) ? mag : undefined,
      magnitudeUnit: typeof chosen.magnitudeUnit === 'string' ? chosen.magnitudeUnit : undefined,
      sourceUrl: typeof src?.url === 'string' && /^https?:\/\//i.test(src.url) ? src.url : undefined,
      sourceName: typeof src?.id === 'string' ? src.id : 'NASA EONET',
      closed: Boolean(ev.closed),
    });
  }

  return out;
}
