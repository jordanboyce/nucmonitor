// @ts-expect-error — JS module, no declaration file
import { getCorsHeaders, isDisallowedOrigin } from './_cors.js';
// @ts-expect-error — JS module, no declaration file
import { validateApiKey } from './_api-key.js';
import { isPartnerMode } from './_partner-access.js';
// @ts-expect-error — JS module, no declaration file
import { checkRateLimit } from './_rate-limit.js';
// @ts-expect-error — JS module, no declaration file
import { jsonResponse } from './_json-response.js';
// @ts-expect-error — JS module, no declaration file
import { captureSilentError } from './_sentry-edge.js';
import {
  buildFederalRegisterNrcUrl,
  FEDERAL_REGISTER_NRC_INDEX,
  mergeFederalRegisterDocuments,
  parseFederalRegisterResponse,
  type NrcFederalRegisterDocument,
} from '../shared/nrc-federal-register';

export const config = { runtime: 'edge' };

// NRC Federal Register filings proxy: fetches the latest Nuclear Regulatory
// Commission rules, proposed rules, and notices plus all currently-open public
// comment periods from the public Federal Register API (federalregister.gov),
// normalizes docket IDs, and returns compact JSON with edge caching.

const FETCH_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 3 * 1024 * 1024;
const CACHE_CONTROL = 'public, s-maxage=1800, max-age=600, stale-while-revalidate=7200';
const USER_AGENT = 'NucMonitor/1.0 (+https://github.com/jordanboyce/nucmonitor; US nuclear facility hub)';
const EASTERN_OFFSET_MS = 5 * 60 * 60 * 1000;

export interface NrcFederalRegisterPayload {
  fetchedAt: string;
  source: string;
  documents: NrcFederalRegisterDocument[];
}

async function fetchFrQuery(url: string): Promise<NrcFederalRegisterDocument[] | null> {
  try {
    const resp = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!resp.ok) return null;
    const declared = Number(resp.headers.get('content-length') || 0);
    if (declared > MAX_BODY_BYTES) return null;
    const text = await resp.text();
    if (text.length > MAX_BODY_BYTES) return null;
    return parseFederalRegisterResponse(JSON.parse(text));
  } catch {
    return null;
  }
}

export async function collectNrcFederalRegister(now: Date): Promise<NrcFederalRegisterPayload | null> {
  const easternToday = new Date(now.getTime() - EASTERN_OFFSET_MS).toISOString().slice(0, 10);
  const [recent, openComments] = await Promise.all([
    fetchFrQuery(buildFederalRegisterNrcUrl({ perPage: 60 })),
    fetchFrQuery(buildFederalRegisterNrcUrl({ perPage: 40, openCommentsSince: easternToday })),
  ]);
  if (recent === null && openComments === null) return null;
  const documents = mergeFederalRegisterDocuments([recent ?? [], openComments ?? []]);
  return {
    fetchedAt: now.toISOString(),
    source: FEDERAL_REGISTER_NRC_INDEX,
    documents,
  };
}

export default async function handler(req: Request): Promise<Response> {
  const corsHeaders = getCorsHeaders(req, 'GET, OPTIONS');

  if (isDisallowedOrigin(req)) {
    return jsonResponse({ error: 'Origin not allowed' }, 403, corsHeaders);
  }
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders);
  }

  const partnerMode = isPartnerMode();
  if (partnerMode) {
    const keyCheck = await validateApiKey(req);
    if (keyCheck.required && !keyCheck.valid) {
      return jsonResponse({ error: keyCheck.error }, 401, corsHeaders);
    }
  }

  const rateLimitResponse = await checkRateLimit(req, corsHeaders);
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const payload = await collectNrcFederalRegister(new Date());
    if (!payload) {
      return jsonResponse({ error: 'Federal Register NRC API unavailable' }, 502, corsHeaders);
    }
    return jsonResponse(payload, 200, {
      ...corsHeaders,
      'Cache-Control': partnerMode ? 'private, no-store' : CACHE_CONTROL,
      'X-Upstream-Source': 'federalregister.gov',
    });
  } catch (error) {
    captureSilentError(error, {
      tags: { route: 'api/nrc-federal-register', step: 'collect' },
      fingerprint: ['api/nrc-federal-register', 'collect'],
    });
    return jsonResponse({ error: 'Federal Register NRC fetch failed' }, 502, corsHeaders);
  }
}
