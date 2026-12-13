import { Panel } from './Panel';
import { escapeHtml, unsafeRawHtml } from '@/utils/sanitize';
import { bindActivationKeys } from '@/utils/activation';
import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';
import {
  fetchNrcReactorStatus,
  NRC_REACTOR_STATUS_PAGE,
  type NrcReactorStatusResult,
  type NrcUnitStatus,
} from '@/services/nrc-reactor-status';
import {
  getNrcRegion,
  NRC_REGION_NAMES,
  nrcDocketUrl,
  nrcFacilityPageUrl,
} from '@/config/us-nuclear-facilities';
import { unitPowerHistory } from '@/shared/nrc-reactor-status';
import {
  getNuclearWatchlist,
  NUCLEAR_WATCHLIST_CHANGED_EVENT,
  toggleNuclearWatchlist,
} from '@/services/nuclear-watchlist';
import { estimateFleetOnlineMwe } from '@/services/nuclear-fleet-brief';
import { nuclearSiteRiskStore } from '@/services/nuclear-site-risk-store';
import { printFleetMorningBrief, printSiteBrief } from './nuclear-site-ui';

type StatusFilter = 'all' | 'reduced' | 'offline' | 'changed';
type NrcRegion = 0 | 1 | 2 | 3 | 4;

const FILTER_LABELS: Record<StatusFilter, string> = {
  all: 'All units',
  reduced: 'Reduced power',
  offline: 'Offline',
  changed: 'Changed today',
};

function powerClass(power: number): string {
  if (power >= 100) return 'nrs-power-full';
  if (power <= 0) return 'nrs-power-off';
  if (power < 50) return 'nrs-power-low';
  return 'nrs-power-reduced';
}

function formatDelta(delta: number | undefined): string {
  if (delta === undefined || delta === 0) return '';
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta}`;
}

function sparkline(points: Array<{ date: string; power: number }>): string {
  const recent = points.slice(-30);
  if (recent.length < 2) return '';
  const w = 90;
  const h = 18;
  const step = w / (recent.length - 1);
  const path = recent
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${(h - (p.power / 100) * (h - 2) - 1).toFixed(1)}`)
    .join(' ');
  return `<svg class="nrs-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}

function matchesUnitQuery(u: NrcUnitStatus, q: string): boolean {
  if (!q) return true;
  const hay = [
    u.unit,
    u.reason,
    u.change,
    u.facility?.name ?? '',
    u.facility?.state ?? '',
    u.facility?.operator ?? '',
    u.unitRecord?.docket ?? '',
    u.unitRecord?.type ?? '',
  ].join(' ').toLowerCase();
  return q.split(/\s+/).every((term) => hay.includes(term));
}

export class NuclearReactorStatusPanel extends Panel {
  private data: NrcReactorStatusResult | null = null;
  private filter: StatusFilter = 'reduced';
  private region: NrcRegion = 0;
  private mySitesOnly = false;
  private query = '';
  private expandedUnit: string | null = null;
  private watched = getNuclearWatchlist();
  private onLocationClick?: (lat: number, lon: number, facilityId?: string) => void;

  private readonly onWatchlistChanged = (): void => {
    this.watched = getNuclearWatchlist();
    this.render();
  };

  constructor() {
    super({
      id: 'nuclear-reactor-status',
      title: 'NRC Reactor Power Status',
      showCount: true,
      trackActivity: true,
      defaultRowSpan: 2,
      infoTooltip:
        'Daily power level of every operating US commercial reactor as reported to the NRC Operations Center ' +
        '(Power Reactor Status Report). Reasons and change notes are the NRC\'s own text. ' +
        'Updated once per calendar day; the report date is shown in the footer.',
    });
    this.showLoading('Loading NRC power reactor status…');
    window.addEventListener(NUCLEAR_WATCHLIST_CHANGED_EVENT, this.onWatchlistChanged);

    this.content.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const chip = target.closest<HTMLElement>('.nrs-filter[data-filter]');
      if (chip?.dataset.filter) {
        this.filter = chip.dataset.filter as StatusFilter;
        this.render();
        return;
      }
      const mySites = target.closest<HTMLElement>('[data-nrs-toggle="my-sites"]');
      if (mySites) {
        this.mySitesOnly = !this.mySitesOnly;
        this.render();
        return;
      }
      const morningBrief = target.closest<HTMLElement>('[data-nrs-action="fleet-brief"]');
      if (morningBrief) {
        printFleetMorningBrief();
        return;
      }
      const refreshBtn = target.closest<HTMLElement>('[data-nrs-action="refresh"]');
      if (refreshBtn) {
        void this.fetchData();
        return;
      }
      const siteBrief = target.closest<HTMLElement>('.nrs-brief');
      if (siteBrief?.dataset.facility) {
        e.stopPropagation();
        const summary = nuclearSiteRiskStore.getSnapshot().byId.get(siteBrief.dataset.facility);
        if (summary) printSiteBrief(summary);
        return;
      }
      const watchBtn = target.closest<HTMLElement>('.nrs-watch');
      if (watchBtn?.dataset.facility) {
        e.stopPropagation();
        toggleNuclearWatchlist(watchBtn.dataset.facility);
        this.watched = getNuclearWatchlist();
        this.render();
        return;
      }
      const locate = target.closest<HTMLElement>('.nrs-locate[data-lat]');
      if (locate) {
        e.stopPropagation();
        const lat = Number(locate.dataset.lat);
        const lon = Number(locate.dataset.lon);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          this.onLocationClick?.(lat, lon, locate.dataset.facility || undefined);
        }
        return;
      }
      if (target.closest('a, input, select, button')) return;
      const row = target.closest<HTMLElement>('.nrs-row');
      if (row?.dataset.unit) {
        this.expandedUnit = this.expandedUnit === row.dataset.unit ? null : row.dataset.unit;
        this.render();
      }
    });
    this.content.addEventListener('change', (e) => {
      const select = (e.target as HTMLElement).closest<HTMLSelectElement>('.nrs-region');
      if (!select) return;
      const value = Number(select.value);
      this.region = value >= 1 && value <= 4 ? (value as NrcRegion) : 0;
      this.render();
    });
    this.content.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement;
      if (!input.classList.contains('nrs-search')) return;
      this.query = input.value.trim().toLowerCase();
      this.renderTableOnly();
    });
    bindActivationKeys(this.content, '.nrs-row');
  }

  public setLocationClickHandler(handler: (lat: number, lon: number, facilityId?: string) => void): void {
    this.onLocationClick = handler;
  }

  public override destroy(): void {
    window.removeEventListener(NUCLEAR_WATCHLIST_CHANGED_EVENT, this.onWatchlistChanged);
    super.destroy();
  }

  public async fetchData(): Promise<void> {
    try {
      const result = await fetchNrcReactorStatus();
      if (!result) {
        this.showError('NRC reactor status unavailable', () => void this.fetchData());
        return;
      }
      this.data = result;
      this.setCount(result.units.length);
      this.render();
    } catch (error) {
      console.warn('[NuclearReactorStatusPanel] fetch failed', error);
      if (!this.data) this.showError('NRC reactor status unavailable', () => void this.fetchData());
    }
  }

  private filteredUnits(): NrcUnitStatus[] {
    if (!this.data) return [];
    let units = this.data.units;
    switch (this.filter) {
      case 'reduced': units = units.filter((u) => u.power < 100); break;
      case 'offline': units = units.filter((u) => u.power <= 0); break;
      case 'changed': units = units.filter((u) => (u.delta ?? 0) !== 0 || u.change.length > 0); break;
      default: break;
    }
    return units.filter((u) => {
      if (this.region !== 0) {
        const reg = u.facility ? getNrcRegion(u.facility.state) : undefined;
        if (reg !== this.region) return false;
      }
      if (this.mySitesOnly && (!u.facility || !this.watched.has(u.facility.id))) return false;
      return matchesUnitQuery(u, this.query);
    });
  }

  private tableHtml(): string {
    if (!this.data) return '';
    const units = this.filteredUnits().sort((a, b) => a.power - b.power || a.unit.localeCompare(b.unit));
    if (units.length === 0) {
      const msg = this.mySitesOnly && this.watched.size === 0
        ? 'Your site list is empty — star facilities to filter by your sites.'
        : this.query || this.region !== 0 || this.mySitesOnly
          ? 'No reactor units match these filters.'
          : this.filter === 'all' ? 'No units reported.' : 'Every reported unit is at full power.';
      return `<div class="panel-empty">${escapeHtml(msg)}</div>`;
    }

    const rows = units.map((u) => {
      const facility = u.facility;
      const region = facility ? getNrcRegion(facility.state) : undefined;
      const expanded = this.expandedUnit === u.unit;
      const delta = formatDelta(u.delta);
      const docket = u.unitRecord?.docket;
      const nrcPage = nrcFacilityPageUrl(docket);
      const watching = facility ? this.watched.has(facility.id) : false;
      const meta = facility
        ? `${watching ? '★ ' : ''}${escapeHtml(facility.state)}${region ? ` · ${escapeHtml(NRC_REGION_NAMES[region])}` : ''}${u.unitRecord?.type ? ` · ${escapeHtml(u.unitRecord.type)}` : ''}${u.unitRecord?.netMwe ? ` · ${u.unitRecord.netMwe} MWe` : ''}`
        : 'Unmatched to registry';
      const detail = expanded
        ? `<tr class="nrs-detail"><td colspan="4">
              <div class="nrs-detail-grid">
                <div><span class="nrs-detail-label">Reason</span><span>${escapeHtml(u.reason || '—')}</span></div>
                <div><span class="nrs-detail-label">Change</span><span>${escapeHtml(u.change || '—')}</span></div>
                <div><span class="nrs-detail-label">Yesterday</span><span>${u.previousPower === undefined ? '—' : `${u.previousPower}%`}</span></div>
                <div><span class="nrs-detail-label">Operator</span><span>${escapeHtml(facility?.operator ?? '—')}</span></div>
                <div><span class="nrs-detail-label">Docket</span><span>${docket ? `<a href="${nrcDocketUrl(docket)}" target="_blank" rel="noopener" title="ADAMS documents for docket ${escapeHtml(docket)}">${escapeHtml(docket)} ↗</a>` : '—'}</span></div>
                <div><span class="nrs-detail-label">License</span><span>${u.unitRecord?.licenseExpires ? `expires ${u.unitRecord.licenseExpires}` : '—'}</span></div>
              </div>
              <div class="nrs-detail-spark">30-day power ${sparkline(unitPowerHistory(this.data!.history, u.unit))}</div>
              <div class="ner-actions">
                ${facility ? `<button type="button" class="nrs-locate" data-lat="${facility.lat}" data-lon="${facility.lon}" data-facility="${escapeHtml(facility.id)}">Show on map + EPZ</button>
                <button type="button" class="nrs-locate nrs-watch${watching ? ' active' : ''}" data-facility="${escapeHtml(facility.id)}" aria-pressed="${watching}">${watching ? '★ Watching' : '☆ Watch'}</button>
                <button type="button" class="nrs-locate nrs-brief" data-facility="${escapeHtml(facility.id)}">Print site brief</button>` : ''}
                ${nrcPage ? `<a class="ner-source" href="${escapeHtml(nrcPage)}" target="_blank" rel="noopener">NRC unit page ↗</a>` : ''}
              </div>
            </td></tr>`
        : '';
      return `
        <tr class="nrs-row${expanded ? ' expanded' : ''}" data-unit="${escapeHtml(u.unit)}" tabindex="0" aria-expanded="${expanded}">
          <td class="nrs-unit"><div class="nrs-unit-name">${escapeHtml(u.unit)}</div><div class="nrs-unit-meta">${meta}</div></td>
          <td class="nrs-power">
            <div class="nrs-power-wrap">
              <span class="nrs-power-pill ${powerClass(u.power)}">${u.power}%</span>
              <span class="nrs-power-bar" aria-hidden="true"><span class="nrs-power-fill ${powerClass(u.power)}" style="width:${Math.max(0, Math.min(100, u.power))}%"></span></span>
            </div>
          </td>
          <td class="nrs-delta ${u.delta && u.delta < 0 ? 'down' : u.delta && u.delta > 0 ? 'up' : ''}">${escapeHtml(delta)}</td>
          <td class="nrs-reason">${escapeHtml(u.reason || u.change || '')}</td>
        </tr>${detail}`;
    }).join('');

    return `<table class="nrs-table"><thead><tr><th>Unit</th><th>Power</th><th>Δ</th><th>NRC note</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  private renderTableOnly(): void {
    const host = this.content.querySelector<HTMLElement>('.nrs-list');
    if (!host) {
      this.render();
      return;
    }
    setTrustedHtml(host, trustedHtml(this.tableHtml(), 'NuclearReactorStatusPanel table render: all dynamic values escaped'));
  }

  private render(): void {
    if (!this.data) return;
    const { summary } = this.data;
    const cap = estimateFleetOnlineMwe(this.data);

    const chips = (Object.keys(FILTER_LABELS) as StatusFilter[]).map((key) => {
      const count = key === 'all' ? this.data!.units.length
        : key === 'reduced' ? summary.reducedPower + summary.offline
          : key === 'offline' ? summary.offline
            : this.data!.units.filter((u) => (u.delta ?? 0) !== 0 || u.change.length > 0).length;
      return `<button type="button" class="nrs-filter${this.filter === key ? ' active' : ''}" data-filter="${key}">${escapeHtml(FILTER_LABELS[key])} <span class="nrs-filter-count">${count}</span></button>`;
    }).join('');

    const regionOptions = ([0, 1, 2, 3, 4] as const).map((r) =>
      `<option value="${r}"${this.region === r ? ' selected' : ''}>${r === 0 ? 'All regions' : escapeHtml(NRC_REGION_NAMES[r])}</option>`).join('');

    const provBadge = this.data.sample === 'fallback'
      ? '<span class="nuc-prov-pill nuc-prov-sample">◆ SAMPLE FALLBACK</span>'
      : this.data.sample === 'overrides'
        ? '<span class="nuc-prov-pill nuc-prov-sample">● LIVE NRC + SAMPLE OVERLAY</span>'
        : '<span class="nuc-prov-pill nuc-prov-live">● LIVE · nrc.gov</span>';
    const updatedTime = this.data.fetchedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const html = `
      <div class="nuc-prov-bar">
        ${provBadge}
        <span class="nuc-prov-meta">Report ${escapeHtml(summary.reportDate)} · synced ${escapeHtml(updatedTime)}</span>
        <button type="button" class="nuc-prov-refresh" data-nrs-action="refresh" title="Refresh NRC Power Reactor Status">↻ Refresh</button>
      </div>
      <div class="nrs-summary">
        <div class="nrs-card"><span class="nrs-card-label">Units reported</span><span class="nrs-card-value">${summary.unitsReported}</span></div>
        <div class="nrs-card nrs-card-full"><span class="nrs-card-label">At 100%</span><span class="nrs-card-value">${summary.atFullPower}</span></div>
        <div class="nrs-card nrs-card-reduced"><span class="nrs-card-label">Reduced</span><span class="nrs-card-value">${summary.reducedPower}</span></div>
        <div class="nrs-card nrs-card-off"><span class="nrs-card-label">Offline</span><span class="nrs-card-value">${summary.offline}</span></div>
        <div class="nrs-card"><span class="nrs-card-label">Fleet avg</span><span class="nrs-card-value">${summary.averagePower}%</span></div>
        <div class="nrs-card"><span class="nrs-card-label">Est. online</span><span class="nrs-card-value">${cap.onlineMwe ? `${(cap.onlineMwe / 1000).toFixed(1)} GW` : '—'}</span></div>
      </div>
      <div class="nfd-toolbar">
        <input type="search" class="nfd-search nrs-search" placeholder="Search unit, state, operator, docket, reason…" value="${escapeHtml(this.query)}" aria-label="Search reactor units">
      </div>
      <div class="nrs-filters">${chips}</div>
      <div class="nrs-filters ner-toolbar">
        <select class="ner-region nrs-region" aria-label="NRC region">${regionOptions}</select>
        <button type="button" class="nrs-filter${this.mySitesOnly ? ' active' : ''}" data-nrs-toggle="my-sites" aria-pressed="${this.mySitesOnly}">★ My sites <span class="nrs-filter-count">${this.watched.size}</span></button>
        <button type="button" class="nsu-action nsu-brief-btn" data-nrs-action="fleet-brief" title="Print or save a one-page US Nuclear Fleet Morning Brief PDF">📋 Morning brief</button>
      </div>
      <div class="nrs-list">${this.tableHtml()}</div>
      <div class="nrs-footer">
        Report date ${escapeHtml(summary.reportDate)} · Source: <a href="${NRC_REACTOR_STATUS_PAGE}" target="_blank" rel="noopener">NRC Power Reactor Status Reports</a>
        ${this.data.sample === 'overrides' ? ' · Rows marked SAMPLE are simulated for demonstration' : this.data.sample === 'fallback' ? ' · SAMPLE DATA: the live NRC file could not be loaded; every row is simulated' : ''}
        ${this.data.unmatchedUnits.length ? ` · ${this.data.unmatchedUnits.length} unit label${this.data.unmatchedUnits.length === 1 ? '' : 's'} not matched to the registry` : ''}
      </div>
    `;
    this.setSafeContent(unsafeRawHtml(html, 'NuclearReactorStatusPanel render: all dynamic values escaped'));
  }
}
