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

// ── NOAA NHC Active Tropical Cyclones ────────────────────────────────────────

export const PUBLIC_NHC_STORMS_URL = 'https://www.nhc.noaa.gov/CurrentStorms.json';

/**
 * Parse NOAA NHC `CurrentStorms.json` into `ParsedEonetEvent` records so active
 * Atlantic/Gulf/Pacific tropical cyclones show up directly in EPZ all-hazards
 * watch even without a Railway worker.
 */
export function parseNhcCurrentStormsJson(raw: unknown): ParsedEonetEvent[] {
  if (!raw || typeof raw !== 'object') return [];
  const storms = (raw as { activeStorms?: unknown }).activeStorms;
  if (!Array.isArray(storms)) return [];

  const out: ParsedEonetEvent[] = [];
  for (const item of storms) {
    if (!item || typeof item !== 'object') continue;
    const s = item as {
      id?: unknown;
      name?: unknown;
      classification?: unknown;
      intensity?: unknown;
      pressure?: unknown;
      latitudeNumeric?: unknown;
      longitudeNumeric?: unknown;
      lastUpdate?: unknown;
      publicAdvisory?: { url?: unknown };
    };
    const id = String(s.id ?? '').trim();
    const name = String(s.name ?? '').trim();
    const lat = Number(s.latitudeNumeric);
    const lon = Number(s.longitudeNumeric);
    if (!id || !name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;

    const cls = String(s.classification ?? 'TC').trim();
    const intensityKt = Number(s.intensity);
    const pressureMb = Number(s.pressure);
    const title = `${cls} ${name}${Number.isFinite(intensityKt) && intensityKt > 0 ? ` (${intensityKt} kt)` : ''}`;
    const descParts: string[] = [];
    if (Number.isFinite(intensityKt) && intensityKt > 0) descParts.push(`Max winds ${intensityKt} kt`);
    if (Number.isFinite(pressureMb) && pressureMb > 0) descParts.push(`Min pressure ${pressureMb} mb`);
    const advisoryUrl = typeof s.publicAdvisory?.url === 'string' && /^https?:\/\//i.test(s.publicAdvisory.url)
      ? s.publicAdvisory.url
      : 'https://www.nhc.noaa.gov/';

    out.push({
      id: `nhc-${id}`,
      title,
      description: descParts.join(' · ') || 'Active tropical cyclone tracked by NOAA NHC',
      category: 'severeStorms',
      categoryTitle: 'Tropical Cyclone (NHC)',
      lat,
      lon,
      date: parseDateSafe(s.lastUpdate, Date.now()),
      magnitude: Number.isFinite(intensityKt) ? intensityKt : undefined,
      magnitudeUnit: 'kt',
      sourceUrl: advisoryUrl,
      sourceName: 'NOAA NHC',
      closed: false,
    });
  }
  return out;
}

// ── NOAA SWPC Space Weather (Geomagnetic G-Scale / Kp) ───────────────────────

export const PUBLIC_SWPC_SCALES_URL = 'https://services.swpc.noaa.gov/products/noaa-scales.json';
export const PUBLIC_SWPC_KP_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json';

export interface ParsedSwpcSpaceWeather {
  gNow: number;
  gText: string;
  sNow: number;
  rNow: number;
  kp: number | null;
  kpAt: string | null;
  updatedAt: string | null;
}

export function parseSwpcSpaceWeather(scalesRaw: unknown, kpRaw: unknown): ParsedSwpcSpaceWeather {
  let gNow = 0;
  let gText = 'none';
  let sNow = 0;
  let rNow = 0;
  let updatedAt: string | null = null;

  if (scalesRaw && typeof scalesRaw === 'object') {
    const current = (scalesRaw as Record<string, unknown>)['0'] as {
      DateStamp?: unknown;
      TimeStamp?: unknown;
      G?: { Scale?: unknown; Text?: unknown };
      S?: { Scale?: unknown };
      R?: { Scale?: unknown };
    } | undefined;
    if (current && typeof current === 'object') {
      const gVal = Number(current.G?.Scale);
      const sVal = Number(current.S?.Scale);
      const rVal = Number(current.R?.Scale);
      if (Number.isFinite(gVal)) gNow = Math.max(0, Math.min(5, gVal));
      if (Number.isFinite(sVal)) sNow = Math.max(0, Math.min(5, sVal));
      if (Number.isFinite(rVal)) rNow = Math.max(0, Math.min(5, rVal));
      if (typeof current.G?.Text === 'string' && current.G.Text.trim()) gText = current.G.Text.trim();
      if (typeof current.DateStamp === 'string' && typeof current.TimeStamp === 'string') {
        updatedAt = `${current.DateStamp}T${current.TimeStamp}Z`;
      }
    }
  }

  let kp: number | null = null;
  let kpAt: string | null = null;
  if (Array.isArray(kpRaw) && kpRaw.length > 1) {
    const last = kpRaw[kpRaw.length - 1];
    if (Array.isArray(last) && last.length >= 2) {
      const parsedKp = Number(last[1]);
      if (Number.isFinite(parsedKp)) {
        kp = parsedKp;
        kpAt = typeof last[0] === 'string' ? last[0] : null;
      }
    }
  }

  return { gNow, gText, sNow, rNow, kp, kpAt, updatedAt };
}

// ── Safecast Public US Radiation Measurements ────────────────────────────────

export const PUBLIC_SAFECAST_US_URL =
  'https://api.safecast.org/measurements.json?latitude=39.5&longitude=-98.35&distance=2400000&order=captured_at+desc&per_page=30';

export interface ParsedSafecastObservation {
  id: string;
  location: string;
  lat: number;
  lon: number;
  valueNsvH: number;
  observedAt: Date;
  severity: 'normal' | 'elevated' | 'spike';
  convertedFromCpm: boolean;
}

/**
 * Parse Safecast public JSON measurements into normalized nSv/h radiation
 * observations (typical US background is 50–150 nSv/h; >300 elevated; >800 spike).
 */
export function parseSafecastMeasurementsJson(raw: unknown): ParsedSafecastObservation[] {
  if (!Array.isArray(raw)) return [];
  const out: ParsedSafecastObservation[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const m = item as {
      id?: unknown;
      latitude?: unknown;
      longitude?: unknown;
      value?: unknown;
      unit?: unknown;
      captured_at?: unknown;
      location_name?: unknown;
    };
    const lat = Number(m.latitude);
    const lon = Number(m.longitude);
    const val = Number(m.value);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(val) || val < 0) continue;
    if (lat < 18 || lat > 72 || lon < -175 || lon > -65) continue;

    const unit = String(m.unit ?? '').toLowerCase();
    let valueNsvH = val;
    let convertedFromCpm = false;
    if (unit === 'cpm') {
      // Standard Safecast bGeigie conversion (~334 CPM ≈ 1 µSv/h = 1000 nSv/h)
      valueNsvH = Math.round((val / 334) * 1000);
      convertedFromCpm = true;
    } else if (unit === 'usv/h' || unit === 'µsv/h') {
      valueNsvH = Math.round(val * 1000);
    } else if (unit !== 'nsv/h' && unit !== '') {
      continue;
    }

    const severity: ParsedSafecastObservation['severity'] =
      valueNsvH >= 800 ? 'spike' : valueNsvH >= 300 ? 'elevated' : 'normal';

    out.push({
      id: `safecast-${String(m.id ?? `${lat.toFixed(3)}_${lon.toFixed(3)}`)}`,
      location: typeof m.location_name === 'string' && m.location_name.trim()
        ? m.location_name.trim()
        : `US Station (${lat.toFixed(2)}, ${lon.toFixed(2)})`,
      lat,
      lon,
      valueNsvH,
      observedAt: parseDateSafe(m.captured_at, Date.now()),
      severity,
      convertedFromCpm,
    });
  }
  return out;
}

// ── NASA FIRMS Direct CSV Parser (BYOK MAP_KEY) ──────────────────────────────

export interface ParsedNasaFirmsFire {
  lat: number;
  lon: number;
  brightness: number;
  frp: number;
  confidence: 'high' | 'nominal' | 'low';
  acqDate: string;
  daynight: string;
}

export function parseNasaFirmsCsv(csv: string, limit = 400): ParsedNasaFirmsFire[] {
  const lines = csv.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const header = lines[0]!.split(',').map((h) => h.trim().toLowerCase());
  const idx = (name: string) => header.indexOf(name);
  const latI = idx('latitude');
  const lonI = idx('longitude');
  const brightI = idx('bright_ti4') >= 0 ? idx('bright_ti4') : idx('brightness');
  const frpI = idx('frp');
  const confI = idx('confidence');
  const dateI = idx('acq_date');
  const dnI = idx('daynight');
  if (latI < 0 || lonI < 0) return [];

  const out: ParsedNasaFirmsFire[] = [];
  for (let i = 1; i < lines.length && out.length < limit; i++) {
    const cols = lines[i]!.split(',');
    const lat = Number(cols[latI]);
    const lon = Number(cols[lonI]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const brightness = brightI >= 0 ? Number(cols[brightI]) || 320 : 320;
    const frp = frpI >= 0 ? Number(cols[frpI]) || 0 : 0;
    const rawConf = (confI >= 0 ? cols[confI] : 'n')?.trim().toLowerCase() ?? 'n';
    const confidence: ParsedNasaFirmsFire['confidence'] =
      rawConf === 'h' || rawConf === 'high' || Number(rawConf) >= 80
        ? 'high'
        : rawConf === 'l' || rawConf === 'low' || (Number.isFinite(Number(rawConf)) && Number(rawConf) < 40)
          ? 'low'
          : 'nominal';
    out.push({
      lat,
      lon,
      brightness,
      frp,
      confidence,
      acqDate: (dateI >= 0 ? cols[dateI]?.trim() : '') || new Date().toISOString().slice(0, 10),
      daynight: (dnI >= 0 ? cols[dnI]?.trim() : '') || 'D',
    });
  }
  return out;
}

// ── EIA-930 Hourly Nuclear Generation Parser (BYOK EIA API v2) ───────────────

export interface ParsedEiaNuclearSnapshot {
  period: string;
  usTotalMw: number;
  byRespondent: Array<{ respondent: string; name: string; mw: number }>;
}

export function parseEia930NuclearJson(raw: unknown): ParsedEiaNuclearSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const rows = (raw as { response?: { data?: unknown } }).response?.data;
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const latestPeriod = String((rows[0] as { period?: unknown }).period ?? '').trim();
  if (!latestPeriod) return null;

  let usTotalMw = 0;
  const byRespondent: Array<{ respondent: string; name: string; mw: number }> = [];
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue;
    const r = item as { period?: unknown; respondent?: unknown; 'respondent-name'?: unknown; value?: unknown };
    if (String(r.period ?? '').trim() !== latestPeriod) continue;
    const resp = String(r.respondent ?? '').trim();
    const mw = Number(r.value);
    if (!resp || !Number.isFinite(mw) || mw <= 0) continue;
    if (resp === 'US48') {
      usTotalMw = mw;
    } else {
      byRespondent.push({
        respondent: resp,
        name: String(r['respondent-name'] ?? resp).trim(),
        mw,
      });
    }
  }
  if (usTotalMw === 0 && byRespondent.length > 0) {
    usTotalMw = byRespondent.reduce((sum, x) => sum + x.mw, 0);
  }
  byRespondent.sort((a, b) => b.mw - a.mw);
  return { period: latestPeriod, usTotalMw: Math.round(usTotalMw), byRespondent };
}
