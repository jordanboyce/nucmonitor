import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  parseEia930NuclearJson,
  parseEonetEventsJson,
  parseNasaFirmsCsv,
  parseNhcCurrentStormsJson,
  parseNwsAlertsGeoJson,
  parseSafecastMeasurementsJson,
  parseSwpcSpaceWeather,
  parseUsgsEarthquakesGeoJson,
} from '../shared/public-federal-hazards.ts';

describe('public federal hazard fallback parsers', () => {
  it('parses NWS active alerts GeoJSON, computes centroids, and drops expired or geometry-less items', () => {
    const now = Date.parse('2026-08-20T15:00:00Z');
    const alerts = parseNwsAlertsGeoJson({
      features: [
        {
          id: 'https://api.weather.gov/alerts/urn:oid:test-1',
          geometry: {
            type: 'Polygon',
            coordinates: [[[-90.5, 29.9], [-90.3, 29.9], [-90.3, 30.1], [-90.5, 30.1], [-90.5, 29.9]]],
          },
          properties: {
            id: 'urn:oid:test-1',
            event: 'Hurricane Warning',
            severity: 'Extreme',
            headline: 'Hurricane Warning issued for St. Charles Parish',
            description: 'Damaging winds expected near Mississippi River corridor.',
            areaDesc: 'St. Charles Parish, LA',
            onset: '2026-08-20T14:00:00Z',
            expires: '2026-08-21T02:00:00Z',
            senderName: 'NWS New Orleans LA',
          },
        },
        {
          id: 'https://api.weather.gov/alerts/urn:oid:expired',
          geometry: { type: 'Point', coordinates: [-90.4, 30.0] },
          properties: {
            id: 'urn:oid:expired',
            event: 'Tornado Warning',
            severity: 'Extreme',
            expires: '2026-08-20T12:00:00Z',
          },
        },
        {
          id: 'https://api.weather.gov/alerts/urn:oid:no-geom',
          geometry: null,
          properties: {
            id: 'urn:oid:no-geom',
            event: 'Heat Advisory',
            severity: 'Moderate',
            expires: '2026-08-21T02:00:00Z',
          },
        },
      ],
    }, now);

    assert.equal(alerts.length, 1);
    const first = alerts[0]!;
    assert.equal(first.event, 'Hurricane Warning');
    assert.equal(first.severity, 'Extreme');
    assert.equal(first.source, 'NWS');
    assert.equal(first.geometryPrecision, 'polygon');
    assert.ok(first.centroid);
    assert.ok(Math.abs(first.centroid[0] - (-90.42)) < 0.05);
    assert.ok(Math.abs(first.centroid[1] - 29.98) < 0.05);
  });

  it('parses USGS earthquake GeoJSON features cleanly', () => {
    const quakes = parseUsgsEarthquakesGeoJson({
      features: [
        {
          id: 'ci12345',
          properties: {
            mag: 4.3,
            place: '18 km W of San Luis Obispo, CA',
            time: 1787238000000,
            url: 'https://earthquake.usgs.gov/earthquakes/eventpage/ci12345',
          },
          geometry: { type: 'Point', coordinates: [-120.85, 35.21, 9.4] },
        },
        {
          id: 'bad',
          properties: { mag: null, time: 1787238000000 },
          geometry: { type: 'Point', coordinates: [-120.85, 35.21] },
        },
      ],
    });

    assert.equal(quakes.length, 1);
    assert.equal(quakes[0]!.id, 'usgs-ci12345');
    assert.equal(quakes[0]!.magnitude, 4.3);
    assert.equal(quakes[0]!.depthKm, 9.4);
    assert.equal(quakes[0]!.location.latitude, 35.21);
    assert.equal(quakes[0]!.location.longitude, -120.85);
    assert.equal(quakes[0]!.source, 'usgs');
  });

  it('parses NASA EONET open events and picks the most recent geometry', () => {
    const events = parseEonetEventsJson({
      events: [
        {
          id: 'EONET_9001',
          title: 'Hurricane Test',
          closed: null,
          categories: [{ id: 'severeStorms', title: 'Severe Storms' }],
          sources: [{ id: 'NHC', url: 'https://www.nhc.noaa.gov/' }],
          geometry: [
            { date: '2026-08-19T00:00:00Z', type: 'Point', coordinates: [-88.0, 26.0], magnitudeValue: 70, magnitudeUnit: 'kts' },
            { date: '2026-08-20T12:00:00Z', type: 'Point', coordinates: [-90.2, 29.4], magnitudeValue: 105, magnitudeUnit: 'kts' },
          ],
        },
      ],
    });

    assert.equal(events.length, 1);
    assert.equal(events[0]!.id, 'EONET_9001');
    assert.equal(events[0]!.category, 'severeStorms');
    assert.equal(events[0]!.lat, 29.4);
    assert.equal(events[0]!.lon, -90.2);
    assert.equal(events[0]!.magnitude, 105);
    assert.equal(events[0]!.sourceName, 'NHC');
  });

  it('parses NOAA NHC active tropical cyclones cleanly', () => {
    const storms = parseNhcCurrentStormsJson({
      activeStorms: [
        {
          id: 'al052026',
          name: 'Marisol',
          classification: 'HU',
          intensity: 100,
          pressure: 955,
          latitudeNumeric: 28.4,
          longitudeNumeric: -89.8,
          lastUpdate: '2026-08-21T15:00:00Z',
          publicAdvisory: { url: 'https://www.nhc.noaa.gov/text/refresh/MIATCPAT5+shtml/211500.shtml' },
        },
      ],
    });
    assert.equal(storms.length, 1);
    assert.equal(storms[0]!.id, 'nhc-al052026');
    assert.match(storms[0]!.title, /HU Marisol/);
    assert.equal(storms[0]!.lat, 28.4);
    assert.equal(storms[0]!.lon, -89.8);
    assert.equal(storms[0]!.sourceName, 'NOAA NHC');
  });

  it('parses NOAA SWPC geomagnetic scale and planetary K-index', () => {
    const swpc = parseSwpcSpaceWeather(
      { '0': { DateStamp: '2026-12-14', TimeStamp: '18:00:00', G: { Scale: '3', Text: 'strong' }, S: { Scale: '1' }, R: { Scale: '0' } } },
      [['time_tag', 'Kp'], ['2026-12-14 15:00:00.000', '4.33'], ['2026-12-14 18:00:00.000', '7.00']],
    );
    assert.equal(swpc.gNow, 3);
    assert.equal(swpc.gText, 'strong');
    assert.equal(swpc.kp, 7);
    assert.equal(swpc.updatedAt, '2026-12-14T18:00:00Z');
  });

  it('parses Safecast public US radiation measurements and converts CPM to nSv/h', () => {
    const obs = parseSafecastMeasurementsJson([
      { id: 101, latitude: 30.0, longitude: -90.4, value: 33.4, unit: 'cpm', captured_at: '2026-12-14T12:00:00Z', location_name: 'Killona LA' },
      { id: 102, latitude: 40.2, longitude: -76.7, value: 450, unit: 'nSv/h', captured_at: '2026-12-14T12:00:00Z' },
      { id: 103, latitude: 35.6, longitude: 139.7, value: 80, unit: 'nSv/h' }, // outside US bounding box
    ]);
    assert.equal(obs.length, 2);
    assert.equal(obs[0]!.valueNsvH, 100);
    assert.equal(obs[0]!.convertedFromCpm, true);
    assert.equal(obs[0]!.severity, 'normal');
    assert.equal(obs[1]!.severity, 'elevated');
  });

  it('parses NASA FIRMS VIIRS CSV rows and EIA-930 nuclear generation JSON', () => {
    const fires = parseNasaFirmsCsv('latitude,longitude,bright_ti4,frp,confidence,acq_date,daynight\n35.2,-120.8,352.4,42.5,h,2026-12-14,D\n');
    assert.equal(fires.length, 1);
    assert.equal(fires[0]!.confidence, 'high');
    assert.equal(fires[0]!.frp, 42.5);

    const eia = parseEia930NuclearJson({
      response: {
        data: [
          { period: '2026-12-14T17', respondent: 'US48', 'respondent-name': 'US Lower 48', value: '94200' },
          { period: '2026-12-14T17', respondent: 'PJM', 'respondent-name': 'PJM Interconnection', value: '31500' },
          { period: '2026-12-14T17', respondent: 'MISO', 'respondent-name': 'MISO', value: '12400' },
        ],
      },
    });
    assert.ok(eia);
    assert.equal(eia.usTotalMw, 94200);
    assert.equal(eia.byRespondent.length, 2);
    assert.equal(eia.byRespondent[0]!.respondent, 'PJM');
  });
});

describe('NRC public-demo vs partner-mode access guard', () => {
  it('enforces API key in partner mode and allows public-demo GET without session', async () => {
    const prevAccessMode = process.env.ACCESS_MODE;
    const prevFetch = globalThis.fetch;
    try {
      const { default: statusHandler } = await import('../api/nrc-reactor-status.js');

      process.env.ACCESS_MODE = 'partner';
      const partnerResp = await statusHandler(new Request('https://nucmonitor.example/api/nrc-reactor-status', {
        method: 'GET',
        headers: { Origin: 'https://nucmonitor.example' },
      }));
      assert.equal(partnerResp.status, 401);

      delete process.env.ACCESS_MODE;
      globalThis.fetch = (async () => new Response('ReportDt|Unit|Power|Reason|Change\n08/20/2026|Waterford 3|100||\n', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })) as typeof fetch;

      const publicResp = await statusHandler(new Request('https://nucmonitor.example/api/nrc-reactor-status', {
        method: 'GET',
        headers: { Origin: 'https://nucmonitor.example' },
      }));
      assert.equal(publicResp.status, 200);
      assert.match(publicResp.headers.get('Cache-Control') ?? '', /public/);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevAccessMode === undefined) delete process.env.ACCESS_MODE;
      else process.env.ACCESS_MODE = prevAccessMode;
    }
  });
});
