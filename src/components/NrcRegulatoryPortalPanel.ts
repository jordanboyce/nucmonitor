import { Panel } from './Panel';
import { escapeHtml, unsafeRawHtml } from '@/utils/sanitize';
import { bindActivationKeys } from '@/utils/activation';
import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';
import {
  adamsKeywordUrl,
  nrcDocketUrl,
  type UsNuclearFacility,
} from '@/config/us-nuclear-facilities';
import {
  CFR_QUICK_REFS,
  NRC_PORTAL_CATEGORY_LABELS,
  NRC_PORTAL_RESOURCES,
  type NrcPortalCategory,
} from '@/config/nrc-portal-resources';
import {
  daysUntilCommentClose,
  ecfrTitle10Url,
  FEDERAL_REGISTER_NRC_INDEX,
  FEDERAL_REGISTER_TYPE_LABELS,
  normalizeNrcFacilityDocket,
  parseAdamsLookupInput,
  type FederalRegisterDocType,
} from '../../shared/nrc-federal-register';
import {
  fetchNrcFederalRegister,
  type NrcFederalRegisterDocWithFacility,
  type NrcFederalRegisterResult,
} from '@/services/nrc-federal-register';
import {
  getNuclearWatchlist,
  NUCLEAR_WATCHLIST_CHANGED_EVENT,
  toggleNuclearWatchlist,
} from '@/services/nuclear-watchlist';

type PortalTab = 'register' | 'portal';
type RegisterFilter = 'all' | 'open-comments' | 'rules' | 'notices';
type PortalCategoryFilter = 'all' | NrcPortalCategory;

const REGISTER_FILTERS: Array<{ key: RegisterFilter; label: string }> = [
  { key: 'all', label: 'All filings' },
  { key: 'open-comments', label: 'Open comments' },
  { key: 'rules', label: 'Rules & proposed' },
  { key: 'notices', label: 'Notices & LARs' },
];

const PORTAL_CATEGORIES: PortalCategoryFilter[] = [
  'all',
  'nrc-core',
  'opex-pra',
  'federal-ep',
  'standards-global',
];

function formatShortDate(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });
}

function commentBadgeHtml(commentsCloseOn: string | undefined, now: Date): string {
  if (!commentsCloseOn) return '';
  const days = daysUntilCommentClose(commentsCloseOn, now);
  if (days === null) return '';
  if (days < 0) return `<span class="nrp-comment nrp-comment-closed" title="Comments closed ${escapeHtml(commentsCloseOn)}">Closed</span>`;
  if (days === 0) return `<span class="nrp-comment nrp-comment-urgent" title="Comments close today (${escapeHtml(commentsCloseOn)})">Closes today</span>`;
  if (days <= 14) return `<span class="nrp-comment nrp-comment-urgent" title="Comments close ${escapeHtml(commentsCloseOn)}">${days}d left</span>`;
  return `<span class="nrp-comment nrp-comment-open" title="Comments close ${escapeHtml(commentsCloseOn)}">${days}d open</span>`;
}

function docTypeClass(type: FederalRegisterDocType): string {
  if (type === 'RULE') return 'nrp-type-rule';
  if (type === 'PRORULE') return 'nrp-type-prorule';
  return 'nrp-type-notice';
}

function matchesRegisterQuery(doc: NrcFederalRegisterDocWithFacility, q: string): boolean {
  if (!q) return true;
  const hay = [
    doc.documentNumber,
    doc.title,
    doc.action ?? '',
    doc.abstract ?? '',
    ...doc.docketIds,
    ...doc.normalizedFacilityDockets,
    ...doc.cfrReferences.map((c) => `${c.title} cfr ${c.part} part ${c.part}`),
    ...doc.facilityMatches.flatMap((f) => [f.name, f.state, f.operator]),
  ].join(' ').toLowerCase();
  return q.split(/\s+/).every((term) => hay.includes(term));
}

/**
 * NRC Federal Register & Nuclear Portal: live NRC rulemaking, license amendment
 * notices and public comment deadlines from federalregister.gov, paired with an
 * instant 10 CFR / ADAMS lookup bar and a categorized portal directory of
 * authoritative US and international nuclear resources.
 */
export class NrcRegulatoryPortalPanel extends Panel {
  private tab: PortalTab = 'register';
  private data: NrcFederalRegisterResult | null = null;
  private loading = true;
  private failed = false;
  private regFilter: RegisterFilter = 'all';
  private mySitesOnly = false;
  private regQuery = '';
  private expandedDoc: string | null = null;
  private portalCategory: PortalCategoryFilter = 'all';
  private portalQuery = '';
  private watched = getNuclearWatchlist();
  private onLocationClick?: (lat: number, lon: number, facilityId?: string) => void;

  private readonly onWatchlistChanged = (): void => {
    this.watched = getNuclearWatchlist();
    this.render();
  };

  constructor() {
    super({
      id: 'nuclear-regulatory-portal',
      title: 'NRC Federal Register & Portal',
      showCount: true,
      trackActivity: true,
      className: 'panel-wide',
      defaultRowSpan: 2,
      infoTooltip:
        'Live Nuclear Regulatory Commission filings from the Federal Register API (rules, proposed rules, license ' +
        'amendment requests, environmental notices and public comment deadlines), cross-linked to US nuclear registry ' +
        'dockets. Includes an instant 10 CFR eCFR / ADAMS lookup bar and a curated directory of NRC, INL, DOE, EPA, ' +
        'FEMA and IAEA nuclear resources.',
    });

    window.addEventListener(NUCLEAR_WATCHLIST_CHANGED_EVENT, this.onWatchlistChanged);

    this.content.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      const tabBtn = target.closest<HTMLElement>('[data-nrp-tab]');
      if (tabBtn?.dataset.nrpTab) {
        this.tab = tabBtn.dataset.nrpTab as PortalTab;
        this.render();
        return;
      }

      const regChip = target.closest<HTMLElement>('.nrp-reg-filter');
      if (regChip?.dataset.filter) {
        this.regFilter = regChip.dataset.filter as RegisterFilter;
        this.render();
        return;
      }

      const mySites = target.closest<HTMLElement>('[data-nrp-toggle="my-sites"]');
      if (mySites) {
        this.mySitesOnly = !this.mySitesOnly;
        this.render();
        return;
      }

      const catChip = target.closest<HTMLElement>('.nrp-portal-cat');
      if (catChip?.dataset.category) {
        this.portalCategory = catChip.dataset.category as PortalCategoryFilter;
        this.render();
        return;
      }

      const watchBtn = target.closest<HTMLElement>('.nrp-watch');
      if (watchBtn?.dataset.facility) {
        e.stopPropagation();
        toggleNuclearWatchlist(watchBtn.dataset.facility);
        this.watched = getNuclearWatchlist();
        this.render();
        return;
      }

      const locateBtn = target.closest<HTMLElement>('.nrp-locate');
      if (locateBtn?.dataset.facility) {
        e.stopPropagation();
        const lat = Number(locateBtn.dataset.lat);
        const lon = Number(locateBtn.dataset.lon);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          this.onLocationClick?.(lat, lon, locateBtn.dataset.facility);
        }
        return;
      }

      const retryBtn = target.closest<HTMLElement>('.nrp-retry');
      if (retryBtn) {
        void this.fetchData();
        return;
      }

      if (target.closest('a, input, button, form')) return;

      const row = target.closest<HTMLElement>('.nrp-doc-row');
      if (row?.dataset.doc) {
        this.expandedDoc = this.expandedDoc === row.dataset.doc ? null : row.dataset.doc;
        this.render();
      }
    });

    this.content.addEventListener('submit', (e) => {
      const form = e.target as HTMLFormElement;
      if (form.classList.contains('nrp-cfr-form')) {
        e.preventDefault();
        const input = form.querySelector<HTMLInputElement>('input');
        const url = ecfrTitle10Url(input?.value ?? '');
        window.open(url, '_blank', 'noopener,noreferrer');
        return;
      }
      if (form.classList.contains('nrp-adams-form')) {
        e.preventDefault();
        const input = form.querySelector<HTMLInputElement>('input');
        const parsed = parseAdamsLookupInput(input?.value ?? '');
        const url = !parsed
          ? 'https://adams-search.nrc.gov/'
          : parsed.kind === 'docket'
            ? nrcDocketUrl(parsed.normalized)
            : adamsKeywordUrl(parsed.normalized);
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    });

    this.content.addEventListener('input', (e) => {
      const input = e.target as HTMLInputElement;
      if (input.classList.contains('nrp-reg-search')) {
        this.regQuery = input.value.trim().toLowerCase();
        this.renderRegisterBody();
        return;
      }
      if (input.classList.contains('nrp-portal-search')) {
        this.portalQuery = input.value.trim().toLowerCase();
        this.renderPortalBody();
      }
    });

    bindActivationKeys(this.content, '.nrp-doc-row');
    this.render();
  }

  public setLocationClickHandler(handler: (lat: number, lon: number, facilityId?: string) => void): void {
    this.onLocationClick = handler;
  }

  public setTab(tab: PortalTab): void {
    this.tab = tab;
    this.render();
  }

  public async fetchData(): Promise<void> {
    this.loading = !this.data;
    this.failed = false;
    if (this.loading) this.render();
    try {
      const result = await fetchNrcFederalRegister();
      if (!result) {
        this.failed = !this.data;
      } else {
        this.data = result;
        this.failed = false;
      }
    } catch (error) {
      console.warn('[NrcRegulatoryPortalPanel] fetch failed', error);
      this.failed = !this.data;
    } finally {
      this.loading = false;
      this.render();
    }
  }

  public override destroy(): void {
    window.removeEventListener(NUCLEAR_WATCHLIST_CHANGED_EVENT, this.onWatchlistChanged);
    super.destroy();
  }

  private filteredDocs(now: Date): NrcFederalRegisterDocWithFacility[] {
    if (!this.data) return [];
    return this.data.documents.filter((doc) => {
      if (this.mySitesOnly && !doc.facilityMatches.some((f) => this.watched.has(f.id))) return false;
      if (this.regFilter === 'open-comments') {
        const days = daysUntilCommentClose(doc.commentsCloseOn, now);
        if (days === null || days < 0) return false;
      } else if (this.regFilter === 'rules') {
        if (doc.type !== 'RULE' && doc.type !== 'PRORULE') return false;
      } else if (this.regFilter === 'notices') {
        if (doc.type !== 'NOTICE') return false;
      }
      return matchesRegisterQuery(doc, this.regQuery);
    });
  }

  private renderWorkbench(): string {
    const cfrChips = CFR_QUICK_REFS.map((r) =>
      `<a class="nrp-cfr-chip" href="${escapeHtml(ecfrTitle10Url(r.code))}" target="_blank" rel="noopener" title="10 CFR ${escapeHtml(r.code)}: ${escapeHtml(r.title)}">${escapeHtml(r.label)}</a>`,
    ).join('');
    return `
      <div class="nrp-workbench">
        <div class="nrp-lookup-row">
          <form class="nrp-lookup-form nrp-cfr-form">
            <label class="nrp-lookup-label" for="nrp-cfr-input">10 CFR</label>
            <input id="nrp-cfr-input" type="text" class="nrp-lookup-input" placeholder="e.g. 50.72, 50.59, 53, 73" aria-label="Jump to 10 CFR part or section on eCFR">
            <button type="submit" class="nrp-lookup-btn">eCFR ↗</button>
          </form>
          <form class="nrp-lookup-form nrp-adams-form">
            <label class="nrp-lookup-label" for="nrp-adams-input">ADAMS</label>
            <input id="nrp-adams-input" type="text" class="nrp-lookup-input" placeholder="Docket (50-382), ML#, or keyword" aria-label="Search NRC ADAMS Public Search">
            <button type="submit" class="nrp-lookup-btn">ADAMS ↗</button>
          </form>
        </div>
        <div class="nrp-cfr-chips" aria-label="Quick 10 CFR references">${cfrChips}</div>
      </div>`;
  }

  private renderDocDetail(doc: NrcFederalRegisterDocWithFacility): string {
    const docketLinks = doc.docketIds.map((raw) => {
      const norm = normalizeNrcFacilityDocket(raw);
      return norm
        ? `<a href="${escapeHtml(nrcDocketUrl(norm))}" target="_blank" rel="noopener" title="Open ADAMS documents for docket ${escapeHtml(norm)}">${escapeHtml(raw)}</a>`
        : `<a href="${escapeHtml(adamsKeywordUrl(raw))}" target="_blank" rel="noopener" title="Search ADAMS for ${escapeHtml(raw)}">${escapeHtml(raw)}</a>`;
    }).join(' · ');

    const cfrLinks = doc.cfrReferences.map((c) => {
      const label = `${c.title} CFR ${c.part}`;
      return c.title === 10
        ? `<a href="${escapeHtml(ecfrTitle10Url(String(c.part)))}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`
        : escapeHtml(label);
    }).join(' · ');

    const siteButtons = doc.facilityMatches.map((f: UsNuclearFacility) => {
      const watching = this.watched.has(f.id);
      return `<button type="button" class="nrs-locate nrp-locate" data-facility="${escapeHtml(f.id)}" data-lat="${f.lat}" data-lon="${f.lon}">Show ${escapeHtml(f.name)} on map + EPZ</button>
        <button type="button" class="nrs-locate nrp-watch${watching ? ' active' : ''}" data-facility="${escapeHtml(f.id)}" aria-pressed="${watching}">${watching ? '★ Watching' : '☆ Watch'}</button>`;
    }).join(' ');

    return `<tr class="nrs-detail nrp-detail"><td colspan="3">
      <div class="nrs-detail-grid">
        <div><span class="nrs-detail-label">Document #</span><span>${escapeHtml(doc.documentNumber)}</span></div>
        <div><span class="nrs-detail-label">Published</span><span>${escapeHtml(doc.publicationDate)}</span></div>
        <div><span class="nrs-detail-label">Comments close</span><span>${escapeHtml(doc.commentsCloseOn ?? 'Not specified')}</span></div>
        <div><span class="nrs-detail-label">Action</span><span>${escapeHtml(doc.action ?? FEDERAL_REGISTER_TYPE_LABELS[doc.type])}</span></div>
        ${docketLinks ? `<div><span class="nrs-detail-label">Dockets (ADAMS)</span><span>${docketLinks}</span></div>` : ''}
        ${cfrLinks ? `<div><span class="nrs-detail-label">CFR Citations</span><span>${cfrLinks}</span></div>` : ''}
      </div>
      ${doc.abstract ? `<p class="nrp-abstract">${escapeHtml(doc.abstract)}</p>` : ''}
      <div class="ner-actions">
        ${siteButtons}
        <a class="ner-source" href="${escapeHtml(doc.htmlUrl)}" target="_blank" rel="noopener">Federal Register ↗</a>
        ${doc.pdfUrl ? `<a class="ner-source" href="${escapeHtml(doc.pdfUrl)}" target="_blank" rel="noopener">PDF ↗</a>` : ''}
      </div>
    </td></tr>`;
  }

  private renderRegisterBodyHtml(now: Date): string {
    if (this.loading && !this.data) {
      return '<div class="panel-empty">Loading NRC Federal Register filings…</div>';
    }
    if (this.failed && !this.data) {
      return '<div class="panel-empty">Federal Register NRC feed is temporarily unavailable. <button type="button" class="nrs-locate nrp-retry">Retry</button></div>';
    }
    const docs = this.filteredDocs(now);
    if (docs.length === 0) {
      const msg = this.mySitesOnly && this.watched.size === 0
        ? 'Your site list is empty — star facilities in the Directory or Hazards Watch to filter filings by your sites.'
        : 'No NRC Federal Register filings match these filters.';
      return `<div class="panel-empty">${escapeHtml(msg)}</div>`;
    }

    const rows = docs.slice(0, 60).map((doc) => {
      const expanded = this.expandedDoc === doc.documentNumber;
      const cfrTags = doc.cfrReferences.slice(0, 3).map((c) => {
        const label = `${c.title} CFR ${c.part}`;
        return c.title === 10
          ? `<a class="nrp-tag nrp-tag-cfr" href="${escapeHtml(ecfrTitle10Url(String(c.part)))}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`
          : `<span class="nrp-tag">${escapeHtml(label)}</span>`;
      }).join('');
      const siteTags = doc.facilityMatches.slice(0, 2).map((f) => {
        const isWatched = this.watched.has(f.id);
        return `<span class="ner-flag${isWatched ? ' ner-flag-watched' : ''}">${isWatched ? '★ ' : ''}${escapeHtml(f.name)}</span>`;
      }).join('');
      const sampleTag = doc.sample
        ? '<span class="ner-flag ner-flag-sample" title="Simulated for demonstration">Sample</span>'
        : '';
      const docketLine = doc.docketIds.length ? `Docket ${doc.docketIds.slice(0, 3).join(', ')}` : '';
      return `
        <tr class="nrs-row nrp-doc-row${expanded ? ' expanded' : ''}" data-doc="${escapeHtml(doc.documentNumber)}" tabindex="0" aria-expanded="${expanded}">
          <td class="nrp-type-cell">
            <span class="nrp-type-badge ${docTypeClass(doc.type)}">${escapeHtml(FEDERAL_REGISTER_TYPE_LABELS[doc.type])}</span>
            ${commentBadgeHtml(doc.commentsCloseOn, now)}
          </td>
          <td class="ner-main">
            <div class="ner-title">${escapeHtml(doc.title)}</div>
            ${docketLine ? `<div class="nrs-unit-meta">${escapeHtml(docketLine)}</div>` : ''}
            <div class="ner-flags">${sampleTag}${siteTags}${cfrTags}</div>
          </td>
          <td class="ner-date">${escapeHtml(formatShortDate(doc.publicationDate))}<div class="nrs-unit-meta">${escapeHtml(doc.documentNumber)}</div></td>
        </tr>${expanded ? this.renderDocDetail(doc) : ''}`;
    }).join('');

    return `<table class="nrs-table nrp-table"><thead><tr><th>Type / Comments</th><th>Filing</th><th>Published</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  private renderRegisterBody(): void {
    const host = this.content.querySelector<HTMLElement>('.nrp-register-list');
    if (!host) {
      this.render();
      return;
    }
    setTrustedHtml(host, trustedHtml(this.renderRegisterBodyHtml(new Date()), 'NrcRegulatoryPortalPanel register body: all values escaped'));
  }

  private renderPortalBodyHtml(): string {
    const q = this.portalQuery;
    const resources = NRC_PORTAL_RESOURCES.filter((r) => {
      if (this.portalCategory !== 'all' && r.category !== this.portalCategory) return false;
      if (!q) return true;
      const hay = `${r.title} ${r.agency} ${r.summary} ${r.tags.join(' ')}`.toLowerCase();
      return q.split(/\s+/).every((term) => hay.includes(term));
    });
    if (resources.length === 0) {
      return '<div class="panel-empty">No portal resources match your search.</div>';
    }
    const cards = resources.map((r) => `
      <a class="anb-tool nrp-portal-card nrp-cat-${r.category}" href="${escapeHtml(r.url)}" target="_blank" rel="noopener">
        <span class="nrp-portal-meta">
          <span class="anb-tool-kind">${escapeHtml(NRC_PORTAL_CATEGORY_LABELS[r.category])}</span>
          <span class="nrp-agency">${escapeHtml(r.agency)}</span>
        </span>
        <span class="anb-tool-title">${escapeHtml(r.title)} ↗</span>
        <span class="anb-tool-summary">${escapeHtml(r.summary)}</span>
      </a>`).join('');
    return `<div class="anb-tools nrp-portal-grid">${cards}</div>`;
  }

  private renderPortalBody(): void {
    const host = this.content.querySelector<HTMLElement>('.nrp-portal-list');
    if (!host) {
      this.render();
      return;
    }
    setTrustedHtml(host, trustedHtml(this.renderPortalBodyHtml(), 'NrcRegulatoryPortalPanel portal body: all values escaped'));
  }

  private render(): void {
    const now = new Date();
    const docs = this.data?.documents ?? [];
    const openComments = docs.filter((d) => {
      const days = daysUntilCommentClose(d.commentsCloseOn, now);
      return days !== null && days >= 0;
    });
    const closingSoon = openComments.filter((d) => {
      const days = daysUntilCommentClose(d.commentsCloseOn, now);
      return days !== null && days <= 14;
    });
    const rulesCount = docs.filter((d) => d.type === 'RULE' || d.type === 'PRORULE').length;
    const atMySites = docs.filter((d) => d.facilityMatches.some((f) => this.watched.has(f.id))).length;

    const tabs = `
      <div class="panel-tabs nrp-tabs" role="tablist" aria-label="NRC Regulatory & Portal views">
        <button type="button" class="panel-tab${this.tab === 'register' ? ' active' : ''}" role="tab" aria-selected="${this.tab === 'register'}" data-nrp-tab="register">
          Federal Register ${docs.length ? `(${docs.length})` : ''}
        </button>
        <button type="button" class="panel-tab${this.tab === 'portal' ? ' active' : ''}" role="tab" aria-selected="${this.tab === 'portal'}" data-nrp-tab="portal">
          All Things Nuclear Portal (${NRC_PORTAL_RESOURCES.length})
        </button>
      </div>`;

    let bodyHtml = '';
    if (this.tab === 'register') {
      const chips = REGISTER_FILTERS.map(({ key, label }) => {
        const count = key === 'all' ? docs.length
          : key === 'open-comments' ? openComments.length
            : key === 'rules' ? rulesCount
              : docs.filter((d) => d.type === 'NOTICE').length;
        return `<button type="button" class="nrs-filter nrp-reg-filter${this.regFilter === key ? ' active' : ''}" data-filter="${key}">${escapeHtml(label)} <span class="nrs-filter-count">${count}</span></button>`;
      }).join('');

      const liveDocsCount = docs.filter((d) => !d.sample).length;
      const provBadge = this.loading
        ? '<span class="nuc-prov-pill nuc-prov-pending">◌ LOADING · federalregister.gov</span>'
        : this.failed && docs.length === 0
          ? '<span class="nuc-prov-pill nuc-prov-empty">○ UPSTREAM UNAVAILABLE</span>'
          : this.data?.sampleCount && liveDocsCount === 0
            ? '<span class="nuc-prov-pill nuc-prov-sample">◆ SAMPLE FALLBACK</span>'
            : this.data?.sampleCount
              ? '<span class="nuc-prov-pill nuc-prov-sample">● LIVE FR + SAMPLE</span>'
              : '<span class="nuc-prov-pill nuc-prov-live">● LIVE · federalregister.gov</span>';
      const synced = this.data?.fetchedAt
        ? `synced ${this.data.fetchedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        : 'Federal Register API v1';

      bodyHtml = `
        <div class="nuc-prov-bar">
          ${provBadge}
          <span class="nuc-prov-meta">${escapeHtml(synced)}</span>
          <button type="button" class="nuc-prov-refresh nrp-retry" title="Refresh NRC Federal Register filings">↻ Refresh</button>
        </div>
        <div class="nrs-summary">
          <div class="nrs-card"><span class="nrs-card-label">Recent filings</span><span class="nrs-card-value">${docs.length}</span></div>
          <div class="nrs-card nrs-card-full"><span class="nrs-card-label">Open comments</span><span class="nrs-card-value">${openComments.length}</span></div>
          <div class="nrs-card ${closingSoon.length ? 'nrs-card-reduced' : ''}"><span class="nrs-card-label">Closing ≤14 d</span><span class="nrs-card-value">${closingSoon.length}</span></div>
          <div class="nrs-card"><span class="nrs-card-label">Rules / proposed</span><span class="nrs-card-value">${rulesCount}</span></div>
          <div class="nrs-card"><span class="nrs-card-label">At my sites</span><span class="nrs-card-value">${atMySites}</span></div>
        </div>
        <div class="nfd-toolbar">
          <input type="search" class="nfd-search nrp-reg-search" placeholder="Filter by keyword, 10 CFR part, docket (50-382), or plant…" value="${escapeHtml(this.regQuery)}" aria-label="Filter NRC Federal Register filings">
        </div>
        <div class="nrs-filters">
          ${chips}
          <button type="button" class="nrs-filter${this.mySitesOnly ? ' active' : ''}" data-nrp-toggle="my-sites" aria-pressed="${this.mySitesOnly}">★ My sites <span class="nrs-filter-count">${this.watched.size}</span></button>
        </div>
        <div class="nrp-register-list">${this.renderRegisterBodyHtml(now)}</div>
        <div class="nrs-footer">
          Source: <a href="${FEDERAL_REGISTER_NRC_INDEX}" target="_blank" rel="noopener">Federal Register — Nuclear Regulatory Commission</a>
          ${this.data?.sampleCount ? ` · ${this.data.sampleCount} simulated sample filing${this.data.sampleCount === 1 ? '' : 's'} shown for demonstration` : ''}
          · Informational reference; confirm official dockets in ADAMS.
        </div>`;
    } else {
      const catChips = PORTAL_CATEGORIES.map((cat) => {
        const count = cat === 'all'
          ? NRC_PORTAL_RESOURCES.length
          : NRC_PORTAL_RESOURCES.filter((r) => r.category === cat).length;
        const label = cat === 'all' ? 'All resources' : NRC_PORTAL_CATEGORY_LABELS[cat];
        return `<button type="button" class="nrs-filter nrp-portal-cat${this.portalCategory === cat ? ' active' : ''}" data-category="${cat}">${escapeHtml(label)} <span class="nrs-filter-count">${count}</span></button>`;
      }).join('');

      bodyHtml = `
        <div class="nfd-toolbar">
          <input type="search" class="nfd-search nrp-portal-search" placeholder="Search NRC, INL, DOE, IAEA, PRA, ROP, ADAMS, regulations…" value="${escapeHtml(this.portalQuery)}" aria-label="Search Nuclear Portal resources">
        </div>
        <div class="nrs-filters">${catChips}</div>
        <div class="nrp-portal-list">${this.renderPortalBodyHtml()}</div>
        <div class="nrs-footer">
          Curated directory of official US federal (NRC, INL, DOE, EIA, EPA, FEMA, NOAA, USGS) and international (IAEA, OECD-NEA) nuclear portals.
        </div>`;
    }

    const html = `${this.renderWorkbench()}${tabs}${bodyHtml}`;
    this.setSafeContent(unsafeRawHtml(html, 'NrcRegulatoryPortalPanel render: all dynamic values escaped'));
    this.setCount(this.tab === 'register' ? openComments.length || docs.length : NRC_PORTAL_RESOURCES.length);
  }
}
