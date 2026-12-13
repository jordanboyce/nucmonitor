import { SHARED_READ_CREDENTIALS } from '@/config/access-mode';
import { createCircuitBreaker } from '@/utils/circuit-breaker';
import { toApiUrl } from '@/services/runtime';
import { SHOWCASE_SAMPLE_TAG, SHOWCASE_SCENARIO_ENABLED } from '@/config/showcase';
import {
  matchNrcUnitName,
  US_NUCLEAR_FACILITIES,
  type UsNuclearFacility,
} from '@/config/us-nuclear-facilities';
import {
  FEDERAL_REGISTER_NRC_INDEX,
  mergeFederalRegisterDocuments,
  type NrcFederalRegisterDocument,
} from '../../shared/nrc-federal-register';

export { FEDERAL_REGISTER_NRC_INDEX };
export type { NrcFederalRegisterDocument };

export interface NrcFederalRegisterDocWithFacility extends NrcFederalRegisterDocument {
  /** Registry facilities linked to this filing via docket number or site name. */
  facilityMatches: UsNuclearFacility[];
}

export interface NrcFederalRegisterResult {
  fetchedAt: Date;
  source: string;
  documents: NrcFederalRegisterDocWithFacility[];
  sampleCount: number;
}

interface Payload {
  fetchedAt: string;
  source: string;
  documents: NrcFederalRegisterDocument[];
}

const REQUEST_TIMEOUT_MS = 18_000;

const breaker = createCircuitBreaker<Payload>({
  name: 'NRC Federal Register',
  cacheTtlMs: 30 * 60 * 1000,
  persistCache: true,
});

let latestResult: NrcFederalRegisterResult | null = null;

export function getLatestNrcFederalRegister(): NrcFederalRegisterResult | null {
  return latestResult;
}

/** Lazily built map from 8-digit NRC docket -> registry facility. */
let docketToFacility: Map<string, UsNuclearFacility> | null = null;

function getDocketFacilityMap(): Map<string, UsNuclearFacility> {
  if (docketToFacility) return docketToFacility;
  const map = new Map<string, UsNuclearFacility>();
  for (const f of US_NUCLEAR_FACILITIES) {
    if (f.docket) map.set(f.docket, f);
    for (const u of f.units ?? []) {
      if (u.docket) map.set(u.docket, f);
    }
  }
  docketToFacility = map;
  return map;
}

/** Match a Federal Register document to any US nuclear facilities it references. */
export function matchFederalRegisterFacilities(doc: NrcFederalRegisterDocument): UsNuclearFacility[] {
  const byId = new Map<string, UsNuclearFacility>();
  const docketMap = getDocketFacilityMap();

  for (const docket of doc.normalizedFacilityDockets) {
    const f = docketMap.get(docket);
    if (f) byId.set(f.id, f);
  }

  // Fallback to plant-name match in the title when the Federal Register entry
  // omits the numeric facility docket (e.g. generic docket NRC-2026-xxxx).
  if (byId.size === 0) {
    const hit = matchNrcUnitName(doc.title);
    if (hit) byId.set(hit.facility.id, hit.facility);
  }

  return [...byId.values()];
}

export function enrichFederalRegisterDocuments(
  docs: readonly NrcFederalRegisterDocument[],
): NrcFederalRegisterDocWithFacility[] {
  return docs.map((d) => ({
    ...d,
    facilityMatches: matchFederalRegisterFacilities(d),
  }));
}

function isoOffset(now: Date, daysDelta: number): string {
  return new Date(now.getTime() + daysDelta * 86_400_000).toISOString().slice(0, 10);
}

/** Labeled sample Federal Register items shown in showcase mode or offline fallback. */
export function buildShowcaseFederalRegisterDocs(now: Date = new Date()): NrcFederalRegisterDocument[] {
  const tag = SHOWCASE_SAMPLE_TAG;
  return [
    {
      documentNumber: 'SAMPLE-FR-01',
      title: `${tag}: Risk-Informed, Technology-Inclusive Regulatory Framework for Advanced Reactors (10 CFR Part 53)`,
      type: 'PRORULE',
      publicationDate: isoOffset(now, -2),
      commentsCloseOn: isoOffset(now, 12),
      action: 'Proposed rule; extension of comment period',
      abstract: 'Simulated Federal Register notice for demonstration. Illustrates an open rulemaking comment deadline tracked alongside facility operations.',
      docketIds: ['NRC-2019-0062'],
      normalizedFacilityDockets: [],
      cfrReferences: [{ title: 10, part: 53 }, { title: 10, part: 50 }],
      significant: true,
      htmlUrl: FEDERAL_REGISTER_NRC_INDEX,
      sample: true,
    },
    {
      documentNumber: 'SAMPLE-FR-02',
      title: `${tag}: Entergy Operations, Inc.; Waterford Steam Electric Station, Unit 3; License Amendment Request`,
      type: 'NOTICE',
      publicationDate: isoOffset(now, -1),
      commentsCloseOn: isoOffset(now, 6),
      action: 'License amendment application; opportunity to comment, request a hearing',
      abstract: 'Simulated biweekly license amendment notice linked to Waterford 3 (Docket 05000382) to demonstrate docket-to-facility cross-referencing.',
      docketIds: ['50-382', 'NRC-2026-0101'],
      normalizedFacilityDockets: ['05000382'],
      cfrReferences: [{ title: 10, part: 50 }],
      significant: false,
      htmlUrl: FEDERAL_REGISTER_NRC_INDEX,
      sample: true,
    },
    {
      documentNumber: 'SAMPLE-FR-03',
      title: `${tag}: Holtec Palisades, LLC; Palisades Nuclear Plant; Environmental Assessment and Finding of No Significant Impact`,
      type: 'NOTICE',
      publicationDate: isoOffset(now, -4),
      commentsCloseOn: isoOffset(now, 21),
      action: 'Environmental assessment and finding of no significant impact; issuance',
      abstract: 'Simulated restart environmental notice linked to Palisades Nuclear Plant (Docket 05000255).',
      docketIds: ['50-255'],
      normalizedFacilityDockets: ['05000255'],
      cfrReferences: [{ title: 10, part: 51 }, { title: 10, part: 50 }],
      significant: false,
      htmlUrl: FEDERAL_REGISTER_NRC_INDEX,
      sample: true,
    },
  ];
}

function withShowcaseFallback(live: NrcFederalRegisterResult | null): NrcFederalRegisterResult | null {
  if (!SHOWCASE_SCENARIO_ENABLED) return live;
  const now = new Date();
  const sampleDocs = enrichFederalRegisterDocuments(buildShowcaseFederalRegisterDocs(now));
  const liveDocs = (live?.documents ?? []).filter((d) => !d.sample);
  return {
    fetchedAt: live?.fetchedAt ?? now,
    source: live?.source ?? FEDERAL_REGISTER_NRC_INDEX,
    documents: [...sampleDocs, ...liveDocs],
    sampleCount: sampleDocs.length,
  };
}

export async function fetchNrcFederalRegister(): Promise<NrcFederalRegisterResult | null> {
  let payload: Payload;
  try {
    payload = await breaker.execute(async () => {
      const resp = await fetch(toApiUrl('/api/nrc-federal-register'), {
        credentials: SHARED_READ_CREDENTIALS,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!resp.ok) throw new Error(`NRC Federal Register fetch failed: ${resp.status}`);
      const body = await resp.json() as Payload;
      if (!body || !Array.isArray(body.documents)) {
        throw new Error('NRC Federal Register payload malformed');
      }
      return body;
    }, { fetchedAt: '', source: FEDERAL_REGISTER_NRC_INDEX, documents: [] }, {
      shouldCache: (p) => p.documents.length > 0,
    });
  } catch (error) {
    if (SHOWCASE_SCENARIO_ENABLED) {
      latestResult = withShowcaseFallback(latestResult);
      return latestResult;
    }
    throw error;
  }

  if (!payload.documents.length) {
    latestResult = withShowcaseFallback(latestResult);
    return latestResult;
  }

  const merged = mergeFederalRegisterDocuments([payload.documents]);
  const liveResult: NrcFederalRegisterResult = {
    fetchedAt: payload.fetchedAt ? new Date(payload.fetchedAt) : new Date(),
    source: payload.source || FEDERAL_REGISTER_NRC_INDEX,
    documents: enrichFederalRegisterDocuments(merged),
    sampleCount: 0,
  };
  latestResult = withShowcaseFallback(liveResult);
  return latestResult;
}

/** Return Federal Register filings linked to a specific registry facility ID. */
export function getFederalRegisterDocsForFacility(facilityId: string): NrcFederalRegisterDocWithFacility[] {
  const current = latestResult;
  if (!current) return [];
  return current.documents.filter((d) => d.facilityMatches.some((f) => f.id === facilityId));
}
