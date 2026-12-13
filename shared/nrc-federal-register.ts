// NRC Federal Register filings, docket normalization, and 10 CFR / ADAMS
// quick-lookup URL builders.
//
// The Federal Register publishes a free, unauthenticated JSON API for every
// agency. For the Nuclear Regulatory Commission (agency slug
// "nuclear-regulatory-commission"), that covers rules, proposed rules (e.g.
// 10 CFR Part 53), license amendment requests, environmental assessments/EIS,
// exemptions, orders, hearing notices and public comment deadlines.
//
// Pure module (no DOM, no Node built-ins) so the Vercel Edge handler, browser
// services, components and node tests all share one parser and URL contract.

export const FEDERAL_REGISTER_NRC_INDEX = 'https://www.federalregister.gov/agencies/nuclear-regulatory-commission';
export const FEDERAL_REGISTER_API_BASE = 'https://www.federalregister.gov/api/v1/documents.json';
export const ECFR_TITLE_10_BASE = 'https://www.ecfr.gov/current/title-10';

export type FederalRegisterDocType = 'RULE' | 'PRORULE' | 'NOTICE' | 'PRESDOCU';

export const FEDERAL_REGISTER_TYPE_LABELS: Record<FederalRegisterDocType, string> = {
  RULE: 'Final Rule',
  PRORULE: 'Proposed Rule',
  NOTICE: 'Notice',
  PRESDOCU: 'Presidential Doc',
};

export interface FederalRegisterCfrRef {
  title: number;
  part: number;
  chapter?: string;
}

export interface NrcFederalRegisterDocument {
  /** Federal Register document number, e.g. "2026-18421". */
  documentNumber: string;
  title: string;
  type: FederalRegisterDocType;
  /** ISO date (YYYY-MM-DD). */
  publicationDate: string;
  /** ISO date (YYYY-MM-DD) when public comments close, if open/specified. */
  commentsCloseOn?: string;
  /** Short action phrase, e.g. "Proposed rule", "License amendment application; opportunity to comment". */
  action?: string;
  abstract?: string;
  /** Raw NRC docket identifiers as listed by the Federal Register, e.g. "50-382", "NRC-2024-0076". */
  docketIds: string[];
  /** Normalized 8-digit NRC facility dockets derived from docketIds, e.g. "05000382". */
  normalizedFacilityDockets: string[];
  /** CFR parts cited, e.g. [{ title: 10, part: 50 }]. */
  cfrReferences: FederalRegisterCfrRef[];
  significant: boolean;
  htmlUrl: string;
  pdfUrl?: string;
  /** True for labeled showcase / offline fallback items. */
  sample?: boolean;
}

const FR_FIELDS = [
  'document_number',
  'title',
  'type',
  'publication_date',
  'comments_close_on',
  'action',
  'abstract',
  'docket_ids',
  'cfr_references',
  'significant',
  'html_url',
  'pdf_url',
] as const;

/** Build the Federal Register API query URL for NRC documents. */
export function buildFederalRegisterNrcUrl(options: {
  perPage?: number;
  openCommentsSince?: string;
} = {}): string {
  const params = new URLSearchParams();
  params.append('conditions[agencies][]', 'nuclear-regulatory-commission');
  params.set('per_page', String(options.perPage ?? 50));
  params.set('order', 'newest');
  if (options.openCommentsSince) {
    params.set('conditions[comment_date][gte]', options.openCommentsSince);
  }
  for (const field of FR_FIELDS) {
    params.append('fields[]', field);
  }
  return `${FEDERAL_REGISTER_API_BASE}?${params.toString()}`;
}

/**
 * Normalize an NRC facility docket string to the canonical 8-digit form used
 * in `US_NUCLEAR_FACILITIES` and ADAMS:
 *   "50-382"       -> "05000382"
 *   "050-00382"    -> "05000382"
 *   "52-025"       -> "05200025"
 *   "70-1151"      -> "07001151"
 *   "72-1050"      -> "07201050"
 *   "05000382"     -> "05000382"
 * Returns undefined for rulemaking dockets like "NRC-2024-0076" or non-docket text.
 */
export function normalizeNrcFacilityDocket(raw: string): string | undefined {
  const trimmed = raw.trim().replace(/^docket\s*(no\.?|number)?\s*/i, '');
  // Already 8-digit canonical NRC docket (050xxxxx, 052xxxxx, 070xxxxx, 072xxxxx, 040xxxxx, 030xxxxx).
  if (/^0(?:30|40|50|52|70|72)\d{5}$/.test(trimmed)) return trimmed;
  // Hyphenated form: "50-382", "050-00382", "52-00025", "70-1151", "72-1050", "40-8943".
  const m = trimmed.match(/^0?(30|40|50|52|70|72)[-\s]+(\d{1,5})$/);
  if (!m) return undefined;
  const part = m[1]!.padStart(3, '0');
  const num = m[2]!.padStart(5, '0');
  return `${part}${num}`;
}

/** Extract all unique canonical 8-digit NRC facility dockets from docket IDs and text. */
export function extractNormalizedNrcDockets(docketIds: readonly string[], extraText = ''): string[] {
  const out = new Set<string>();
  for (const raw of docketIds) {
    const norm = normalizeNrcFacilityDocket(raw);
    if (norm) out.add(norm);
  }
  // Some Federal Register notices put "Docket No. 50-382" or "05000382" in the title/abstract.
  const inlineRe = /\b(?:0?(?:50|52|70|72)[-\s]\d{2,5}|0(?:50|52|70|72)\d{5})\b/g;
  let m: RegExpExecArray | null;
  while ((m = inlineRe.exec(extraText)) !== null) {
    const norm = normalizeNrcFacilityDocket(m[0]);
    if (norm) out.add(norm);
  }
  return [...out];
}

function normalizeDocType(raw: unknown): FederalRegisterDocType {
  const text = String(raw ?? '').trim().toUpperCase();
  if (text === 'RULE' || text === 'FINAL RULE') return 'RULE';
  if (text === 'PRORULE' || text === 'PROPOSED RULE') return 'PRORULE';
  if (text === 'PRESDOCU' || text === 'PRESIDENTIAL DOCUMENT') return 'PRESDOCU';
  return 'NOTICE';
}

function sanitizeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : undefined;
}

function normalizeIsoDate(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m?.[1];
}

interface RawFrDocument {
  document_number?: unknown;
  title?: unknown;
  type?: unknown;
  publication_date?: unknown;
  comments_close_on?: unknown;
  action?: unknown;
  abstract?: unknown;
  docket_ids?: unknown;
  cfr_references?: unknown;
  significant?: unknown;
  html_url?: unknown;
  pdf_url?: unknown;
}

/** Parse and normalize a Federal Register API JSON response into typed NRC documents. */
export function parseFederalRegisterResponse(json: unknown): NrcFederalRegisterDocument[] {
  if (!json || typeof json !== 'object') return [];
  const results = (json as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];

  const docs: NrcFederalRegisterDocument[] = [];
  for (const item of results as RawFrDocument[]) {
    if (!item || typeof item !== 'object') continue;
    const documentNumber = typeof item.document_number === 'string' ? item.document_number.trim() : '';
    const title = typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim() : '';
    const publicationDate = normalizeIsoDate(item.publication_date);
    const htmlUrl = sanitizeHttpUrl(item.html_url);
    if (!documentNumber || !title || !publicationDate || !htmlUrl) continue;

    const docketIds = Array.isArray(item.docket_ids)
      ? item.docket_ids.filter((d): d is string => typeof d === 'string' && d.trim().length > 0).map((d) => d.trim())
      : [];
    const abstract = typeof item.abstract === 'string'
      ? item.abstract.replace(/\s+/g, ' ').trim() || undefined
      : undefined;
    const action = typeof item.action === 'string'
      ? item.action.replace(/\s+/g, ' ').trim() || undefined
      : undefined;

    const cfrReferences: FederalRegisterCfrRef[] = [];
    if (Array.isArray(item.cfr_references)) {
      for (const ref of item.cfr_references) {
        if (!ref || typeof ref !== 'object') continue;
        const t = Number((ref as { title?: unknown }).title);
        const p = Number((ref as { part?: unknown }).part);
        if (!Number.isInteger(t) || !Number.isInteger(p) || t <= 0 || p <= 0) continue;
        const chapter = typeof (ref as { chapter?: unknown }).chapter === 'string'
          ? (ref as { chapter: string }).chapter.trim() || undefined
          : undefined;
        if (!cfrReferences.some((c) => c.title === t && c.part === p)) {
          cfrReferences.push({ title: t, part: p, ...(chapter ? { chapter } : {}) });
        }
      }
    }

    docs.push({
      documentNumber,
      title,
      type: normalizeDocType(item.type),
      publicationDate,
      commentsCloseOn: normalizeIsoDate(item.comments_close_on),
      action,
      abstract,
      docketIds,
      normalizedFacilityDockets: extractNormalizedNrcDockets(docketIds, `${title} ${abstract ?? ''}`),
      cfrReferences,
      significant: item.significant === true,
      htmlUrl,
      pdfUrl: sanitizeHttpUrl(item.pdf_url),
    });
  }
  return docs;
}

/** Deduplicate by documentNumber and sort newest publicationDate first (then documentNumber desc). */
export function mergeFederalRegisterDocuments(
  lists: ReadonlyArray<readonly NrcFederalRegisterDocument[]>,
): NrcFederalRegisterDocument[] {
  const byNum = new Map<string, NrcFederalRegisterDocument>();
  for (const list of lists) {
    for (const doc of list) {
      if (!byNum.has(doc.documentNumber)) byNum.set(doc.documentNumber, doc);
    }
  }
  return [...byNum.values()].sort((a, b) =>
    b.publicationDate.localeCompare(a.publicationDate)
    || b.documentNumber.localeCompare(a.documentNumber),
  );
}

/**
 * Days remaining until `commentsCloseOn` (inclusive of the closing calendar
 * day in UTC). Returns null when no closing date is set, 0 on the closing day,
 * negative when closed.
 */
export function daysUntilCommentClose(commentsCloseOn: string | undefined, now: Date = new Date()): number | null {
  if (!commentsCloseOn) return null;
  const closeMs = Date.parse(`${commentsCloseOn}T23:59:59Z`);
  if (!Number.isFinite(closeMs)) return null;
  const todayStr = now.toISOString().slice(0, 10);
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  return Math.floor((closeMs - todayMs) / 86_400_000);
}

/**
 * Build an eCFR Title 10 URL from an NRC regulation citation or part number.
 * Examples:
 *   "50.72"             -> ".../title-10/chapter-I/part-50/section-50.72"
 *   "50.72(b)(2)(iv)"   -> ".../title-10/chapter-I/part-50/section-50.72"
 *   "10 CFR 50.59"      -> ".../title-10/chapter-I/part-50/section-50.59"
 *   "Part 53" / "53"    -> ".../title-10/chapter-I/part-53"
 *   "20.1201"           -> ".../title-10/chapter-I/part-20/section-20.1201"
 *   ""                  -> ".../title-10/chapter-I"
 *
 * Title 10 Chapter I is NRC (Parts 0–199); Parts 200+ live in Chapters II–XVII (DOE).
 */
export function ecfrTitle10Url(input: string): string {
  const cleaned = input
    .trim()
    .replace(/^10\s*c\.?f\.?r\.?\s*/i, '')
    .replace(/^(?:part|section|sec\.?|§)\s*/i, '');
  const m = cleaned.match(/^(\d{1,4})(?:\.(\d+[a-z]?))?/i);
  if (!m) return `${ECFR_TITLE_10_BASE}/chapter-I`;
  const partNum = Number(m[1]);
  const section = m[2] ? `${m[1]}.${m[2]}` : undefined;
  const chapter = partNum < 200 ? 'chapter-I' : undefined;
  const base = chapter ? `${ECFR_TITLE_10_BASE}/${chapter}/part-${partNum}` : `${ECFR_TITLE_10_BASE}/part-${partNum}`;
  return section ? `${base}/section-${section}` : base;
}

export interface ParsedAdamsLookup {
  kind: 'docket' | 'accession' | 'keyword';
  normalized: string;
}

/**
 * Classify a quick-lookup query for ADAMS Public Search:
 *   - Facility docket ("05000382", "50-382", "52-025") -> kind: 'docket', normalized 8-digit docket
 *   - ADAMS accession ("ML24123A456") -> kind: 'accession', uppercase ML number
 *   - Anything else -> kind: 'keyword', trimmed text
 */
export function parseAdamsLookupInput(raw: string): ParsedAdamsLookup | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const docket = normalizeNrcFacilityDocket(trimmed);
  if (docket) return { kind: 'docket', normalized: docket };
  if (/^ML\d{5}[A-Z]\d{3}$/i.test(trimmed)) {
    return { kind: 'accession', normalized: trimmed.toUpperCase() };
  }
  return { kind: 'keyword', normalized: trimmed };
}
