import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getUsNuclearFacility } from '../src/config/us-nuclear-facilities.ts';
import { buildSiteBriefDocument } from '../src/services/nuclear-site-brief.ts';
import {
  buildFleetMorningBriefDocument,
  estimateFleetOnlineMwe,
} from '../src/services/nuclear-fleet-brief.ts';
import type { SiteRiskSummary } from '../src/services/nuclear-site-risk.ts';
import type { NrcReactorStatusResult } from '../src/services/nrc-reactor-status.ts';
import type { NrcEventReportsResult } from '../src/services/nrc-event-reports.ts';
import type { NrcFederalRegisterResult } from '../src/services/nrc-federal-register.ts';

describe('Nuclear site brief and fleet morning brief generators', () => {
  const waterford = getUsNuclearFacility('waterford')!;

  const sampleSummary: SiteRiskSummary = {
    facility: waterford,
    status: 'warning',
    score: 95,
    reasons: ['Hurricane Warning inside 10 mi plume EPZ'],
    nearestMi: 4.2,
    plume: { total: 1, highest: 'critical' },
    ingestion: { total: 0, highest: null },
    regional: { total: 0, highest: null },
    signals: [{
      kind: 'weather',
      severity: 'critical',
      zone: 'plume',
      distanceMi: 4.2,
      summary: 'Hurricane Warning covering St. Charles Parish',
      source: 'NWS',
      sourceUrl: 'https://www.weather.gov/',
    }],
  };

  it('includes recent NRC Event Notifications and Federal Register filings in the printable site brief', () => {
    const html = buildSiteBriefDocument(sampleSummary, {
      generatedAt: new Date('2026-10-20T12:00:00Z'),
      power: [{ unit: 'Waterford 3', registryUnit: 'Unit 3', power: 0, delta: -100, reportDate: '2026-10-20', reason: 'Manual scram' }],
      events: [{
        eventNumber: '58123',
        reportDate: '2026-10-20',
        notificationDate: '2026-10-20',
        category: 'power-reactor',
        categoryLabel: 'Power Reactor',
        facility: 'WATERFORD',
        state: 'LA',
        region: 4,
        units: ['3'],
        emergencyClass: 'unusual-event',
        title: 'Automatic reactor trip <script>alert(1)</script>',
        narrative: 'Unit 3 tripped.',
        cfrSections: [{ code: '50.72(b)(2)(iv)(B)', description: 'RPS actuation' }],
        unitStatus: [],
        updated: false,
        retracted: false,
        sourceUrl: 'https://www.nrc.gov/documents-reports/document-collections/events-reports-associated-with/event-notification-reports',
        facilityMatch: waterford,
      }],
      federalRegister: [{
        documentNumber: '2026-21001',
        title: 'Waterford Unit 3 License Amendment Request',
        type: 'NOTICE',
        publicationDate: '2026-10-19',
        commentsCloseOn: '2026-11-18',
        docketIds: ['50-382'],
        normalizedFacilityDockets: ['05000382'],
        cfrReferences: [{ title: 10, part: 50 }],
        significant: false,
        htmlUrl: 'https://www.federalregister.gov/d/2026-21001',
        facilityMatches: [waterford],
      }],
    });

    assert.match(html, /Recent NRC Event Notifications \(14-day\)/);
    assert.match(html, /#58123/);
    assert.match(html, /50\.72\(b\)\(2\)\(iv\)\(B\)/);
    assert.match(html, /Recent Federal Register Filings/);
    assert.match(html, /Waterford Unit 3 License Amendment Request/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  });

  it('estimates online fleet MWe and builds a complete Fleet Morning Brief HTML document', () => {
    const reactorStatus: NrcReactorStatusResult = {
      fetchedAt: new Date('2026-10-20T12:00:00Z'),
      summary: {
        reportDate: '2026-10-20',
        unitsReported: 2,
        atFullPower: 1,
        reducedPower: 0,
        offline: 1,
        averagePower: 50,
        changedSinceYesterday: 1,
      },
      units: [
        {
          reportDate: '2026-10-20',
          unit: 'Waterford 3',
          power: 0,
          previousPower: 100,
          delta: -100,
          reason: 'Storm shutdown',
          change: '100 -> 0',
          facility: waterford,
          unitRecord: waterford.units?.[0],
        },
        {
          reportDate: '2026-10-20',
          unit: 'Palo Verde 1',
          power: 100,
          previousPower: 100,
          delta: 0,
          reason: '',
          change: '',
          unitRecord: { name: 'Unit 1', type: 'PWR', netMwe: 1311, status: 'operating' },
        },
      ],
      history: [],
      unmatchedUnits: [],
    };

    const cap = estimateFleetOnlineMwe(reactorStatus);
    assert.equal(cap.onlineMwe, 1311);
    assert.ok(cap.ratedMwe > 2000);

    const eventReports: NrcEventReportsResult = {
      fetchedAt: new Date('2026-10-20T12:00:00Z'),
      daysCovered: 14,
      daysMissing: 0,
      daysFailed: 0,
      sampleCount: 0,
      events: [{
        eventNumber: '58123',
        reportDate: '2026-10-20',
        notificationDate: '2026-10-20',
        category: 'power-reactor',
        categoryLabel: 'Power Reactor',
        facility: 'WATERFORD',
        state: 'LA',
        region: 4,
        units: ['3'],
        emergencyClass: 'unusual-event',
        title: 'Unusual Event declared for Hurricane Warning',
        narrative: 'Details.',
        cfrSections: [{ code: '50.72(a)(1)(i)', description: 'Emergency class' }],
        unitStatus: [],
        updated: false,
        retracted: false,
        sourceUrl: 'https://www.nrc.gov/',
        facilityMatch: waterford,
      }],
    };

    const federalRegister: NrcFederalRegisterResult = {
      fetchedAt: new Date('2026-10-20T12:00:00Z'),
      source: 'https://www.federalregister.gov/agencies/nuclear-regulatory-commission',
      sampleCount: 0,
      documents: [{
        documentNumber: '2026-21001',
        title: '10 CFR Part 53 Proposed Rule',
        type: 'PRORULE',
        publicationDate: '2026-10-19',
        commentsCloseOn: '2026-10-25',
        docketIds: ['NRC-2019-0062'],
        normalizedFacilityDockets: [],
        cfrReferences: [{ title: 10, part: 53 }],
        significant: true,
        htmlUrl: 'https://www.federalregister.gov/d/2026-21001',
        facilityMatches: [],
      }],
    };

    const html = buildFleetMorningBriefDocument({
      reactorStatus,
      eventReports,
      federalRegister,
      siteSummaries: [sampleSummary],
      watchlist: new Set(['waterford']),
      generatedAt: new Date('2026-10-20T12:00:00Z'),
    });

    assert.match(html, /US Nuclear Fleet Morning Brief/);
    assert.match(html, /My Watched Sites \(1\)/);
    assert.match(html, /Waterford 3/);
    assert.match(html, /1\.3 GW/);
    assert.match(html, /#58123/);
    assert.match(html, /10 CFR Part 53 Proposed Rule/);
    assert.match(html, /5d/);
  });
});
