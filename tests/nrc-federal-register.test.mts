import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFederalRegisterNrcUrl,
  daysUntilCommentClose,
  ecfrTitle10Url,
  extractNormalizedNrcDockets,
  mergeFederalRegisterDocuments,
  normalizeNrcFacilityDocket,
  parseAdamsLookupInput,
  parseFederalRegisterResponse,
} from '../shared/nrc-federal-register.ts';
import {
  buildShowcaseFederalRegisterDocs,
  enrichFederalRegisterDocuments,
  matchFederalRegisterFacilities,
} from '../src/services/nrc-federal-register.ts';
import {
  CFR_QUICK_REFS,
  NRC_PORTAL_CATEGORY_LABELS,
  NRC_PORTAL_RESOURCES,
} from '../src/config/nrc-portal-resources.ts';

describe('NRC Federal Register parser & docket normalization', () => {
  it('normalizes hyphenated and canonical NRC facility dockets and rejects rulemaking dockets', () => {
    assert.equal(normalizeNrcFacilityDocket('50-382'), '05000382');
    assert.equal(normalizeNrcFacilityDocket('050-00382'), '05000382');
    assert.equal(normalizeNrcFacilityDocket('05000382'), '05000382');
    assert.equal(normalizeNrcFacilityDocket('Docket No. 52-025'), '05200025');
    assert.equal(normalizeNrcFacilityDocket('70-1151'), '07001151');
    assert.equal(normalizeNrcFacilityDocket('72-1050'), '07201050');
    assert.equal(normalizeNrcFacilityDocket('NRC-2024-0076'), undefined);
    assert.equal(normalizeNrcFacilityDocket('random text'), undefined);
  });

  it('extracts unique normalized dockets from docket arrays and inline text', () => {
    const dockets = extractNormalizedNrcDockets(
      ['50-382', 'NRC-2026-0001'],
      'See Docket No. 50-382 and 05000458 for River Bend.',
    );
    assert.deepEqual(dockets.sort(), ['05000382', '05000458']);
  });

  it('builds the Federal Register NRC agency API query URL', () => {
    const url = buildFederalRegisterNrcUrl({ perPage: 25, openCommentsSince: '2026-10-20' });
    assert.match(url, /conditions%5Bagencies%5D%5B%5D=nuclear-regulatory-commission/);
    assert.match(url, /per_page=25/);
    assert.match(url, /conditions%5Bcomment_date%5D%5Bgte%5D=2026-10-20/);
  });

  it('parses Federal Register API JSON and filters malformed or unsafe URLs', () => {
    const docs = parseFederalRegisterResponse({
      results: [
        {
          document_number: '2026-21001',
          title: '  Entergy Operations, Inc.; Waterford Unit 3  ',
          type: 'Notice',
          publication_date: '2026-10-20',
          comments_close_on: '2026-11-19',
          action: 'License amendment application',
          abstract: 'Amendment request for technical specifications.',
          docket_ids: ['50-382', 'NRC-2026-0210'],
          cfr_references: [
            { title: 10, part: 50, chapter: 'I' },
            { title: 10, part: 50 },
          ],
          significant: false,
          html_url: 'https://www.federalregister.gov/d/2026-21001',
          pdf_url: 'https://www.govinfo.gov/content/pkg/FR-2026-10-20/pdf/2026-21001.pdf',
        },
        {
          document_number: '2026-BAD',
          title: 'Bad URL item',
          type: 'Notice',
          publication_date: '2026-10-20',
          html_url: 'javascript:alert(1)',
        },
      ],
    });
    assert.equal(docs.length, 1);
    assert.equal(docs[0]!.documentNumber, '2026-21001');
    assert.equal(docs[0]!.type, 'NOTICE');
    assert.deepEqual(docs[0]!.normalizedFacilityDockets, ['05000382']);
    assert.equal(docs[0]!.cfrReferences.length, 1);
    assert.equal(docs[0]!.cfrReferences[0]!.part, 50);
  });

  it('deduplicates and sorts merged document lists newest first', () => {
    const older = parseFederalRegisterResponse({
      results: [{
        document_number: '2026-10001',
        title: 'Older rule',
        type: 'Rule',
        publication_date: '2026-09-01',
        html_url: 'https://www.federalregister.gov/d/2026-10001',
      }],
    });
    const newer = parseFederalRegisterResponse({
      results: [
        {
          document_number: '2026-10001',
          title: 'Older rule duplicate',
          type: 'Rule',
          publication_date: '2026-09-01',
          html_url: 'https://www.federalregister.gov/d/2026-10001',
        },
        {
          document_number: '2026-20002',
          title: 'Newer proposed rule',
          type: 'Proposed Rule',
          publication_date: '2026-10-15',
          html_url: 'https://www.federalregister.gov/d/2026-20002',
        },
      ],
    });
    const merged = mergeFederalRegisterDocuments([older, newer]);
    assert.deepEqual(merged.map((d) => d.documentNumber), ['2026-20002', '2026-10001']);
  });

  it('computes days until comment period closes', () => {
    const now = new Date('2026-10-20T14:00:00Z');
    assert.equal(daysUntilCommentClose(undefined, now), null);
    assert.equal(daysUntilCommentClose('2026-10-20', now), 0);
    assert.equal(daysUntilCommentClose('2026-10-25', now), 5);
    assert.ok((daysUntilCommentClose('2026-10-18', now) ?? 0) < 0);
  });
});

describe('10 CFR eCFR and ADAMS quick-lookup helpers', () => {
  it('builds exact eCFR Title 10 URLs from sections, subsections, and parts', () => {
    assert.equal(ecfrTitle10Url('50.72'), 'https://www.ecfr.gov/current/title-10/chapter-I/part-50/section-50.72');
    assert.equal(ecfrTitle10Url('50.72(b)(2)(iv)(B)'), 'https://www.ecfr.gov/current/title-10/chapter-I/part-50/section-50.72');
    assert.equal(ecfrTitle10Url('10 CFR 50.59'), 'https://www.ecfr.gov/current/title-10/chapter-I/part-50/section-50.59');
    assert.equal(ecfrTitle10Url('Part 53'), 'https://www.ecfr.gov/current/title-10/chapter-I/part-53');
    assert.equal(ecfrTitle10Url('20.1201'), 'https://www.ecfr.gov/current/title-10/chapter-I/part-20/section-20.1201');
    assert.equal(ecfrTitle10Url('830'), 'https://www.ecfr.gov/current/title-10/part-830');
    assert.equal(ecfrTitle10Url(''), 'https://www.ecfr.gov/current/title-10/chapter-I');
  });

  it('classifies ADAMS quick-lookup inputs into docket, accession, or keyword', () => {
    assert.deepEqual(parseAdamsLookupInput('50-382'), { kind: 'docket', normalized: '05000382' });
    assert.deepEqual(parseAdamsLookupInput('05000382'), { kind: 'docket', normalized: '05000382' });
    assert.deepEqual(parseAdamsLookupInput('ml26280a065'), { kind: 'accession', normalized: 'ML26280A065' });
    assert.deepEqual(parseAdamsLookupInput('steam generator'), { kind: 'keyword', normalized: 'steam generator' });
    assert.equal(parseAdamsLookupInput('   '), null);
  });
});

describe('Federal Register facility cross-linking & portal catalog', () => {
  it('links showcase Federal Register filings to US nuclear facilities by docket', () => {
    const docs = enrichFederalRegisterDocuments(buildShowcaseFederalRegisterDocs(new Date('2026-10-20T12:00:00Z')));
    const waterfordDoc = docs.find((d) => d.docketIds.includes('50-382'));
    assert.ok(waterfordDoc, 'expected Waterford 3 sample filing');
    assert.ok(waterfordDoc.facilityMatches.some((f) => f.id === 'waterford'));

    const palisadesDoc = docs.find((d) => d.docketIds.includes('50-255'));
    assert.ok(palisadesDoc, 'expected Palisades sample filing');
    assert.ok(palisadesDoc.facilityMatches.some((f) => f.id === 'palisades'));
  });

  it('falls back to matching a facility from the filing title when no numeric docket is present', () => {
    const matches = matchFederalRegisterFacilities({
      documentNumber: '2026-99999',
      title: 'Diablo Canyon Nuclear Power Plant; Environmental Impact Statement',
      type: 'NOTICE',
      publicationDate: '2026-10-20',
      docketIds: ['NRC-2026-0999'],
      normalizedFacilityDockets: [],
      cfrReferences: [],
      significant: false,
      htmlUrl: 'https://www.federalregister.gov/d/2026-99999',
    });
    assert.ok(matches.some((f) => f.id === 'diablo-canyon'));
  });

  it('keeps the curated nuclear portal directory valid and free of retired nrc.gov paths', () => {
    const ids = new Set<string>();
    for (const r of NRC_PORTAL_RESOURCES) {
      assert.equal(ids.has(r.id), false, `duplicate portal resource id ${r.id}`);
      ids.add(r.id);
      assert.ok(r.category in NRC_PORTAL_CATEGORY_LABELS, `unknown category ${r.category}`);
      assert.match(r.url, /^https?:\/\//i, `invalid URL for ${r.id}`);
      assert.doesNotMatch(r.url, /nrc\.gov\/(reading-rm|reactors|info-finder)\//i, `retired nrc.gov path in ${r.id}`);
      assert.doesNotMatch(r.url, /adams\.nrc\.gov\/wba/i, `retired ADAMS WBA URL in ${r.id}`);
    }
    assert.ok(CFR_QUICK_REFS.length >= 10);
    for (const ref of CFR_QUICK_REFS) {
      assert.match(ecfrTitle10Url(ref.code), /^https:\/\/www\.ecfr\.gov\/current\/title-10\/chapter-I\/part-\d+/);
    }
  });
});
