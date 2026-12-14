/**
 * Executive printable "US Nuclear Fleet Morning Brief" (1–2 pages):
 * combines live NRC Power Reactor Status, 14-day NRC Event Notifications,
 * Facility All-Hazards EPZ Watch (Warning/Watch sites), and open NRC Federal
 * Register rulemaking / comment deadlines into one standalone print/PDF
 * handout for NRC operations, regional briefings, or morning shift calls.
 *
 * Pure string builder: every dynamic value goes through `escapeReportHtml`
 * and every URL through `briefUrl`.
 */

import {
  getNrcRegion,
  NRC_REGION_NAMES,
  US_NUCLEAR_FACILITIES,
  US_NUCLEAR_REGISTRY_AS_OF,
  US_NUCLEAR_REGISTRY_SOURCES,
} from '@/config/us-nuclear-facilities';
import { escapeReportHtml as esc } from '@/utils/export-report';
import type { NrcReactorStatusResult } from '@/services/nrc-reactor-status';
import type { NrcEventReportsResult } from '@/services/nrc-event-reports';
import type { NrcFederalRegisterResult } from '@/services/nrc-federal-register';
import {
  INGESTION_EPZ_MILES,
  PLUME_EPZ_MILES,
  SITE_RISK_STATUS_LABELS,
  summarizeSiteRisk,
  type SiteRiskSummary,
} from '@/services/nuclear-site-risk';
import {
  NRC_EMERGENCY_CLASS_LABELS,
  NRC_EMERGENCY_CLASS_RANK,
} from '../../shared/nrc-event-reports';
import {
  daysUntilCommentClose,
  FEDERAL_REGISTER_NRC_INDEX,
  FEDERAL_REGISTER_TYPE_LABELS,
} from '../../shared/nrc-federal-register';

export interface FleetMorningBriefInput {
  reactorStatus: NrcReactorStatusResult | null;
  eventReports: NrcEventReportsResult | null;
  federalRegister: NrcFederalRegisterResult | null;
  siteSummaries: SiteRiskSummary[];
  watchlist?: Set<string>;
  generatedAt?: Date;
  aiExecutiveSummary?: { text: string; providerLabel: string; model: string } | null;
}

function briefUrl(value: string | undefined): string {
  const raw = (value ?? '').trim();
  return /^https?:\/\//i.test(raw) ? esc(raw) : '';
}

function link(href: string | undefined, text: string): string {
  const url = briefUrl(href);
  return url ? `<a href="${url}">${esc(text)}</a>` : esc(text);
}

/** Estimate total online net electric capacity (MWe) from reported reactor power %. */
export function estimateFleetOnlineMwe(reactorStatus: NrcReactorStatusResult | null): { onlineMwe: number; ratedMwe: number } {
  if (!reactorStatus) return { onlineMwe: 0, ratedMwe: 0 };
  let onlineMwe = 0;
  let ratedMwe = 0;
  for (const u of reactorStatus.units) {
    const cap = u.unitRecord?.netMwe;
    if (!cap || cap <= 0) continue;
    ratedMwe += cap;
    onlineMwe += cap * Math.max(0, Math.min(100, u.power)) / 100;
  }
  return { onlineMwe: Math.round(onlineMwe), ratedMwe: Math.round(ratedMwe) };
}

export function buildFleetMorningBriefDocument(input: FleetMorningBriefInput): string {
  const generatedAt = input.generatedAt ?? new Date();
  const watchlist = input.watchlist ?? new Set<string>();
  const { reactorStatus, eventReports, federalRegister, siteSummaries } = input;

  const riskTotals = summarizeSiteRisk(siteSummaries);
  const flaggedSites = siteSummaries.filter((s) => s.status !== 'normal');
  const cap = estimateFleetOnlineMwe(reactorStatus);

  const reducedUnits = reactorStatus
    ? reactorStatus.units
      .filter((u) => u.power < 100 || Math.abs(u.delta ?? 0) >= 5)
      .sort((a, b) => a.power - b.power || a.unit.localeCompare(b.unit))
    : [];

  const activeEvents = (eventReports?.events ?? []).filter((e) => !e.retracted);
  const declaredEvents = activeEvents.filter((e) => NRC_EMERGENCY_CLASS_RANK[e.emergencyClass] >= NRC_EMERGENCY_CLASS_RANK['unusual-event']);
  const scramEvents = activeEvents.filter((e) =>
    e.unitStatus.some((u) => u.scramCode !== undefined && !/^n$/i.test(u.scramCode))
    || e.cfrSections.some((c) => /rps actuation/i.test(c.description)),
  );

  const frDocs = federalRegister?.documents ?? [];
  const openCommentDocs = frDocs.filter((d) => {
    const days = daysUntilCommentClose(d.commentsCloseOn, generatedAt);
    return days !== null && days >= 0;
  });

  // Optional spotlight for watched facilities
  const watchedFacilities = [...watchlist]
    .map((id) => US_NUCLEAR_FACILITIES.find((f) => f.id === id))
    .filter((f): f is NonNullable<typeof f> => Boolean(f));
  const summaryById = new Map(siteSummaries.map((s) => [s.facility.id, s]));

  const watchedSection = watchedFacilities.length
    ? `<h2>My Watched Sites (${watchedFacilities.length})</h2>
      <table>
        <thead><tr><th>Facility</th><th>Region</th><th>EPZ Status</th><th>Recent ENRs</th><th>Leading Signal</th></tr></thead>
        <tbody>${watchedFacilities.map((f) => {
          const s = summaryById.get(f.id);
          const reg = getNrcRegion(f.state);
          const evCount = activeEvents.filter((e) => e.facilityMatch?.id === f.id).length;
          const status = s?.status ?? 'normal';
          const lead = s?.signals[0]?.summary ?? 'No active EPZ signals';
          return `<tr>
            <td><strong>${esc(f.name)}</strong> (${esc(f.state)})</td>
            <td>${reg ? esc(NRC_REGION_NAMES[reg]) : '—'}</td>
            <td><span class="status status-${esc(status)}">${esc(SITE_RISK_STATUS_LABELS[status])}</span></td>
            <td>${evCount}</td>
            <td>${esc(lead)}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>`
    : '';

  const powerSection = reactorStatus
    ? `<h2>NRC Power Reactor Status · Report Date ${esc(reactorStatus.summary.reportDate)}</h2>
      <table class="kpi">
        <tbody><tr>
          <td><strong>${reactorStatus.summary.unitsReported}</strong><span>Units reported</span></td>
          <td><strong>${reactorStatus.summary.atFullPower}</strong><span>At 100%</span></td>
          <td><strong>${reactorStatus.summary.reducedPower}</strong><span>Reduced</span></td>
          <td><strong>${reactorStatus.summary.offline}</strong><span>Offline (0%)</span></td>
          <td><strong>${reactorStatus.summary.averagePower}%</strong><span>Fleet avg</span></td>
          <td><strong>${cap.onlineMwe ? `${(cap.onlineMwe / 1000).toFixed(1)} GW` : '—'}</strong><span>Est. online${cap.ratedMwe ? ` / ${(cap.ratedMwe / 1000).toFixed(1)} GW` : ''}</span></td>
        </tr></tbody>
      </table>
      ${reducedUnits.length
        ? `<table style="margin-top:6px">
            <thead><tr><th>Unit</th><th>State / Region</th><th>Power</th><th>Δ</th><th>NRC Reason / Change</th></tr></thead>
            <tbody>${reducedUnits.slice(0, 25).map((u) => {
              const st = u.facility?.state ?? '—';
              const reg = u.facility ? getNrcRegion(u.facility.state) : undefined;
              const delta = u.delta ? `${u.delta > 0 ? '+' : ''}${u.delta}` : '—';
              return `<tr>
                <td><strong>${esc(u.unit)}</strong></td>
                <td>${esc(st)}${reg ? ` · R${reg}` : ''}</td>
                <td><strong>${u.power}%</strong></td>
                <td>${esc(delta)}</td>
                <td>${esc(u.reason || u.change || '—')}</td>
              </tr>`;
            }).join('')}</tbody>
          </table>`
        : '<p>Every reported operating unit is at 100% power with no ≥5-point daily changes.</p>'}`
    : '<h2>NRC Power Reactor Status</h2><p>Live NRC status feed not loaded at print time.</p>';

  const eventsSection = `<h2>NRC Event Notifications (14-Day Window) · ${activeEvents.length} Active (${declaredEvents.length} Declared · ${scramEvents.length} Trips)</h2>
    ${activeEvents.length
      ? `<table>
          <thead><tr><th>EN #</th><th>Date</th><th>Class</th><th>Facility / State</th><th>Summary &amp; 10 CFR</th></tr></thead>
          <tbody>${activeEvents.slice(0, 15).map((e) => {
            const cfr = e.cfrSections.map((c) => c.code).slice(0, 3).join(', ');
            return `<tr>
              <td>${link(e.sourceUrl, `#${e.eventNumber}`)}</td>
              <td>${esc(e.notificationDate ?? e.reportDate ?? '—')}</td>
              <td>${esc(NRC_EMERGENCY_CLASS_LABELS[e.emergencyClass])}</td>
              <td><strong>${esc(e.facilityMatch?.name ?? e.facility)}</strong>${e.state ? ` (${esc(e.state)})` : ''}</td>
              <td>${esc(e.title)}${cfr ? ` <code>${esc(cfr)}</code>` : ''}</td>
            </tr>`;
          }).join('')}</tbody>
        </table>`
      : '<p>No active NRC Event Notifications loaded.</p>'}`;

  const hazardsSection = `<h2>Facility All-Hazards EPZ Watch · ${riskTotals.warning} Warning · ${riskTotals.watch} Watch</h2>
    ${flaggedSites.length
      ? `<table>
          <thead><tr><th>Facility</th><th>Status</th><th>${PLUME_EPZ_MILES} / ${INGESTION_EPZ_MILES} mi</th><th>Reason &amp; Leading Signal</th></tr></thead>
          <tbody>${flaggedSites.slice(0, 20).map((s) => `<tr>
            <td><strong>${esc(s.facility.name)}</strong> (${esc(s.facility.state)})</td>
            <td><span class="status status-${esc(s.status)}">${esc(SITE_RISK_STATUS_LABELS[s.status])}</span></td>
            <td>${s.plume.total} / ${s.plume.total + s.ingestion.total}</td>
            <td>${esc(s.reasons.join('; ') || s.signals[0]?.summary || '—')}</td>
          </tr>`).join('')}</tbody>
        </table>`
      : '<p>All 169 tracked US nuclear facilities are currently at Normal EPZ hazard status.</p>'}`;

  const frSection = `<h2>Federal Register — NRC Filings &amp; Open Comment Deadlines (${openCommentDocs.length} Open)</h2>
    ${frDocs.length
      ? `<table>
          <thead><tr><th>Type</th><th>Published</th><th>Comments Close</th><th>Document &amp; Dockets</th></tr></thead>
          <tbody>${(openCommentDocs.length ? openCommentDocs : frDocs).slice(0, 10).map((d) => {
            const days = daysUntilCommentClose(d.commentsCloseOn, generatedAt);
            const closeLabel = d.commentsCloseOn
              ? `${d.commentsCloseOn}${days !== null && days >= 0 ? ` (${days === 0 ? 'today' : `${days}d`})` : ''}`
              : '—';
            const dockets = d.docketIds.slice(0, 3).join(', ');
            return `<tr>
              <td>${esc(FEDERAL_REGISTER_TYPE_LABELS[d.type])}</td>
              <td>${esc(d.publicationDate)}</td>
              <td>${esc(closeLabel)}</td>
              <td>${link(d.htmlUrl, d.title)}${dockets ? ` · <span class="muted">${esc(dockets)}</span>` : ''}</td>
            </tr>`;
          }).join('')}</tbody>
        </table>`
      : '<p>No NRC Federal Register filings loaded.</p>'}`;

  const aiSection = input.aiExecutiveSummary?.text
    ? `<div style="margin:8px 0 10px;padding:7px 9px;border:1px solid #99b;background:#f4f7fb;border-radius:3px;">
        <div style="font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#335;margin-bottom:3px;">AI Executive Synthesis (${esc(input.aiExecutiveSummary.providerLabel)} · ${esc(input.aiExecutiveSummary.model)})</div>
        <div>${esc(input.aiExecutiveSummary.text).replace(/\n/g, '<br>')}</div>
      </div>`
    : '';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>US Nuclear Fleet Morning Brief — ${esc(generatedAt.toISOString().slice(0, 10))}</title>
<style>
  @page { size: letter; margin: 0.45in; }
  body { font: 10.5px/1.38 -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; color: #111; margin: 0; }
  h1 { font-size: 17px; margin: 0 0 2px; }
  h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; margin: 12px 0 4px; border-bottom: 1px solid #888; padding-bottom: 2px; }
  .sub { color: #555; margin-bottom: 8px; }
  .muted { color: #555; }
  .status { display: inline-block; padding: 1px 6px; border-radius: 3px; font-weight: 700; font-size: 9.5px; border: 1px solid #333; }
  .status-warning { background: #fdd; border-color: #b00; color: #800; }
  .status-watch { background: #fff3cd; border-color: #b80; color: #640; }
  .status-normal { background: #e6f4ea; border-color: #2a7; color: #154; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 3px 5px; border-bottom: 1px solid #ddd; vertical-align: top; }
  th { background: #f2f2f2; font-size: 9.5px; text-transform: uppercase; }
  .kpi td { text-align: center; border: 1px solid #ddd; padding: 5px 4px; background: #fafafa; }
  .kpi strong { display: block; font-size: 14px; }
  .kpi span { font-size: 9px; color: #555; text-transform: uppercase; }
  code { font-size: 9.5px; background: #f3f3f3; padding: 0 3px; border-radius: 2px; }
  a { color: #0645ad; }
  .foot { margin-top: 12px; color: #666; font-size: 9px; border-top: 1px solid #ddd; padding-top: 6px; }
</style></head>
<body>
  <h1>NucMonitor — US Nuclear Fleet Morning Brief</h1>
  <div class="sub">Generated ${esc(generatedAt.toISOString().slice(0, 16).replace('T', ' '))} UTC · 169 US registry facilities · Public open-source regulatory &amp; all-hazards rollup</div>
  ${aiSection}
  ${watchedSection}
  ${powerSection}
  ${eventsSection}
  ${hazardsSection}
  ${frSection}
  <div class="foot">
    Informational rollup of public data from ${link(US_NUCLEAR_REGISTRY_SOURCES.nrcReactorStatus, 'NRC Power Reactor Status')},
    ${link(US_NUCLEAR_REGISTRY_SOURCES.nrcEventReports, 'NRC Event Notification Reports')},
    ${link(FEDERAL_REGISTER_NRC_INDEX, 'Federal Register (NRC)')},
    USGS, NWS, NASA FIRMS, NHC/EONET and EPA RadNet. Not an official NRC notification channel; verify against official ADAMS and NRC records before citing.
    Registry reviewed ${esc(US_NUCLEAR_REGISTRY_AS_OF)}.
  </div>
</body></html>`;
}
