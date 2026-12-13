import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  parseEonetEventsJson,
  parseNwsAlertsGeoJson,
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
