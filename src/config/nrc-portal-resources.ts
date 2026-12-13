// Curated "All Things Nuclear" portal directory and 10 CFR quick-reference
// shortcuts for NRC staff, emergency planners, and nuclear researchers.
//
// Pure data module (no imports) so config, components, tests and docs can all
// consume it. All nrc.gov paths follow the 2026 nrc.gov information
// architecture; INL applications sit behind bot protection and are deep links.

export type NrcPortalCategory = 'nrc-core' | 'opex-pra' | 'federal-ep' | 'standards-global';

export const NRC_PORTAL_CATEGORY_LABELS: Record<NrcPortalCategory, string> = {
  'nrc-core': 'NRC Core & Oversight',
  'opex-pra': 'Operating Experience & PRA',
  'federal-ep': 'Federal & Emergency Partners',
  'standards-global': 'Industry, Standards & Global',
};

export interface NrcPortalResource {
  id: string;
  category: NrcPortalCategory;
  title: string;
  agency: string;
  url: string;
  summary: string;
  tags: readonly string[];
}

export interface CfrQuickRef {
  code: string;
  label: string;
  title: string;
}

/** High-frequency 10 CFR parts & sections used daily at the NRC. */
export const CFR_QUICK_REFS: readonly CfrQuickRef[] = [
  { code: '20', label: 'Part 20', title: 'Standards for Protection Against Radiation' },
  { code: '21', label: 'Part 21', title: 'Reporting of Defects and Noncompliance' },
  { code: '50.59', label: '50.59', title: 'Changes, Tests, and Experiments' },
  { code: '50.72', label: '50.72', title: 'Immediate Notification Requirements (Operating Power Reactors)' },
  { code: '50.73', label: '50.73', title: 'Licensee Event Report (LER) System' },
  { code: '52', label: 'Part 52', title: 'Licenses, Certifications, and Approvals (ESPs, DCs, COLs)' },
  { code: '53', label: 'Part 53', title: 'Risk-Informed, Technology-Inclusive Framework for Advanced Reactors' },
  { code: '70', label: 'Part 70', title: 'Domestic Licensing of Special Nuclear Material' },
  { code: '71', label: 'Part 71', title: 'Packaging and Transportation of Radioactive Material' },
  { code: '72', label: 'Part 72', title: 'Independent Storage of Spent Nuclear Fuel (ISFSI)' },
  { code: '73', label: 'Part 73', title: 'Physical Protection of Plants and Materials' },
  { code: '100', label: 'Part 100', title: 'Reactor Site Criteria' },
];

export const NRC_PORTAL_RESOURCES: readonly NrcPortalResource[] = [
  // ── NRC Core & Oversight ──────────────────────────────────────────────────
  {
    id: 'adams-public-search',
    category: 'nrc-core',
    title: 'ADAMS Public Search',
    agency: 'NRC',
    url: 'https://adams-search.nrc.gov/',
    summary: 'Official Agencywide Documents Access and Management System — dockets, inspection reports, LERs, license amendments and correspondence.',
    tags: ['adams', 'docket', 'documents', 'accession', 'ml'],
  },
  {
    id: 'nrc-rop',
    category: 'nrc-core',
    title: 'Reactor Oversight Process (ROP)',
    agency: 'NRC',
    url: 'https://www.nrc.gov/facilities-safety/operating-reactors/reactor-oversight-process-rop',
    summary: 'Plant performance indicators, inspection findings, SDP color assessments and the quarterly Action Matrix.',
    tags: ['rop', 'action matrix', 'inspection', 'sdp', 'performance'],
  },
  {
    id: 'nrc-public-meetings',
    category: 'nrc-core',
    title: 'NRC Public Meeting Schedule',
    agency: 'NRC',
    url: 'https://www.nrc.gov/public-involve/public-meetings',
    summary: 'Upcoming Commission briefings, ACRS meetings, rulemaking workshops and licensing pre-application meetings.',
    tags: ['meetings', 'acrs', 'commission', 'hearing', 'pre-application'],
  },
  {
    id: 'nrc-federal-register',
    category: 'nrc-core',
    title: 'Federal Register — NRC Filings',
    agency: 'NARA / NRC',
    url: 'https://www.federalregister.gov/agencies/nuclear-regulatory-commission',
    summary: 'Rules, proposed rules, biweekly license amendment notices, EIS notices and open public comment dockets.',
    tags: ['federal register', 'rulemaking', 'lar', 'eis', 'comments'],
  },
  {
    id: 'ecfr-title-10',
    category: 'nrc-core',
    title: 'eCFR Title 10, Chapter I (NRC)',
    agency: 'NARA / NRC',
    url: 'https://www.ecfr.gov/current/title-10/chapter-I',
    summary: 'Up-to-date Electronic Code of Federal Regulations for Parts 0–199 (10 CFR Parts 20, 21, 50, 52, 53, 70–73, 100).',
    tags: ['10 cfr', 'ecfr', 'regulations', 'law', 'part 50', 'part 53'],
  },
  {
    id: 'nrc-enforcement',
    category: 'nrc-core',
    title: 'Significant Enforcement Actions',
    agency: 'NRC',
    url: 'https://www.nrc.gov/documents-reports/document-collections/enforcement-documents/significant-enforcement-actions/reactor-licensees',
    summary: 'Escalated enforcement actions, civil penalties, confirmatory orders and notices of violation for reactor and materials licensees.',
    tags: ['enforcement', 'nov', 'order', 'civil penalty'],
  },
  {
    id: 'nrc-generic-comms',
    category: 'nrc-core',
    title: 'Generic Communications',
    agency: 'NRC',
    url: 'https://www.nrc.gov/documents-reports/document-collections/generic-communications',
    summary: 'Regulatory Issue Summaries (RIS), Information Notices (IN), Bulletins (BL) and Generic Letters (GL).',
    tags: ['ris', 'information notice', 'bulletin', 'generic letter'],
  },
  {
    id: 'nrc-nureg-regguides',
    category: 'nrc-core',
    title: 'NUREG & Regulatory Guides',
    agency: 'NRC',
    url: 'https://www.nrc.gov/documents-reports/document-collections',
    summary: 'NRC document collections: NUREG-series technical reports, Regulatory Guides, Standard Review Plans (NUREG-0800) and SECY papers.',
    tags: ['nureg', 'reg guide', 'srp', 'secy', 'guidance'],
  },
  {
    id: 'nrc-new-reactors',
    category: 'nrc-core',
    title: 'New & Advanced Reactors',
    agency: 'NRC',
    url: 'https://www.nrc.gov/facilities-safety/new-reactors',
    summary: 'Design certifications, standard design approvals, construction permits, COL applications and pre-application activities.',
    tags: ['advanced reactors', 'smr', 'part 52', 'part 53', 'licensing'],
  },

  // ── Operating Experience & PRA (INL) ──────────────────────────────────────
  {
    id: 'inl-lersearch',
    category: 'opex-pra',
    title: 'LERSearch (LERs, IRs & ENs)',
    agency: 'NRC / INL',
    url: 'https://lersearch.inl.gov/LERSearchCriteria.aspx',
    summary: 'Full-text search across Licensee Event Reports (10 CFR 50.73), inspection reports and historical event notifications.',
    tags: ['ler', '50.73', 'inspection report', 'inl', 'opex'],
  },
  {
    id: 'inl-nrcoe',
    category: 'opex-pra',
    title: 'NRC Reactor Operational Experience',
    agency: 'NRC / INL',
    url: 'https://nrcoe.inl.gov/',
    summary: 'Industry-wide initiating event frequencies, Loss of Offsite Power (LOOP) studies, component reliability and system studies.',
    tags: ['nrcoe', 'loop', 'initiating events', 'reliability', 'pra'],
  },
  {
    id: 'inl-nrod',
    category: 'opex-pra',
    title: 'NROD — Operating Data',
    agency: 'NRC / INL',
    url: 'https://nrcoe.inl.gov/NROD',
    summary: 'Nuclear Reactor Operating Data: plant-level operational history, scram trends and equipment performance metrics.',
    tags: ['nrod', 'scram', 'trends', 'operating data'],
  },
  {
    id: 'inl-nmed',
    category: 'opex-pra',
    title: 'NMED — Material Events Database',
    agency: 'NRC / INL',
    url: 'https://nmed.inl.gov/',
    summary: 'Nuclear Material Events Database annual reports covering medical, industrial, gauge and Agreement State radiological events.',
    tags: ['nmed', 'materials', 'agreement state', 'radiological'],
  },
  {
    id: 'inl-saphire',
    category: 'opex-pra',
    title: 'SAPHIRE & SPAR Models',
    agency: 'NRC / INL',
    url: 'https://saphire.inl.gov/',
    summary: 'Probabilistic Risk Assessment (PRA) software and Standardized Plant Analysis Risk (SPAR) models users group.',
    tags: ['saphire', 'spar', 'pra', 'risk', 'sdp'],
  },
  {
    id: 'inl-rads',
    category: 'opex-pra',
    title: 'RADS Reliability Calculator',
    agency: 'NRC / INL',
    url: 'http://rads.inl.gov/calculator',
    summary: 'Reliability and Availability Data System parameter estimator for Bayesian reliability and PRA calculations.',
    tags: ['rads', 'bayesian', 'pra', 'calculator'],
  },

  // ── Federal & Emergency Partners ──────────────────────────────────────────
  {
    id: 'doe-ne',
    category: 'federal-ep',
    title: 'DOE Office of Nuclear Energy',
    agency: 'DOE',
    url: 'https://www.energy.gov/ne/office-nuclear-energy',
    summary: 'ARDP demonstration projects, HALEU fuel availability, GAIN vouchers and existing-fleet R&D programs.',
    tags: ['doe', 'ardp', 'haleu', 'gain', 'fuel'],
  },
  {
    id: 'eia-nuclear',
    category: 'federal-ep',
    title: 'EIA Nuclear Outages & Data',
    agency: 'EIA',
    url: 'https://www.eia.gov/nuclear/',
    summary: 'Daily US nuclear generation outage reports, uranium marketing annual report and nuclear fuel cycle statistics.',
    tags: ['eia', 'outages', 'generation', 'uranium', 'statistics'],
  },
  {
    id: 'epa-radnet',
    category: 'federal-ep',
    title: 'EPA RadNet Radiation Monitoring',
    agency: 'EPA',
    url: 'https://www.epa.gov/radnet',
    summary: 'Nationwide near-real-time environmental radiation air monitors and laboratory sampling network.',
    tags: ['epa', 'radnet', 'radiation', 'environmental', 'monitoring'],
  },
  {
    id: 'fema-rep',
    category: 'federal-ep',
    title: 'FEMA Radiological Emergency Preparedness',
    agency: 'FEMA',
    url: 'https://www.fema.gov/emergency-managers/practitioners/hazardous-response-capabilities/radiological-emergency-preparedness',
    summary: 'Offsite EPZ planning guidance, NUREG-0654 / FEMA-REP-1 criteria and biennial evaluated exercises.',
    tags: ['fema', 'rep', 'epz', 'emergency preparedness', 'nureg-0654'],
  },
  {
    id: 'noaa-swpc',
    category: 'federal-ep',
    title: 'NOAA Space Weather Prediction Center',
    agency: 'NOAA',
    url: 'https://www.swpc.noaa.gov/',
    summary: 'Geomagnetic storm (G-scale) alerts and GIC transformer risk relevant to nuclear plant offsite power stability.',
    tags: ['space weather', 'geomagnetic', 'gic', 'grid', 'loop'],
  },
  {
    id: 'usgs-earthquakes',
    category: 'federal-ep',
    title: 'USGS Earthquake Hazards Program',
    agency: 'USGS',
    url: 'https://earthquake.usgs.gov/earthquakes/map/',
    summary: 'Real-time seismic event feeds, ShakeMaps and PGA ground-motion products near reactor sites.',
    tags: ['usgs', 'seismic', 'earthquake', 'shakemap'],
  },

  // ── Industry, Standards & Global ──────────────────────────────────────────
  {
    id: 'iaea-pris',
    category: 'standards-global',
    title: 'IAEA PRIS (Power Reactor Information)',
    agency: 'IAEA',
    url: 'https://pris.iaea.org/PRIS/CountryStatistics/CountryDetails.aspx?current=US',
    summary: 'Authoritative global database of operating, under-construction and shut-down power reactors with lifetime load factors.',
    tags: ['iaea', 'pris', 'global', 'fleet', 'load factor'],
  },
  {
    id: 'iaea-safety-standards',
    category: 'standards-global',
    title: 'IAEA Safety Standards & INES',
    agency: 'IAEA',
    url: 'https://www.iaea.org/resources/safety-standards',
    summary: 'International nuclear safety fundamentals, requirements, guides and International Nuclear Event Scale (INES) reporting.',
    tags: ['iaea', 'ines', 'safety standards', 'international'],
  },
  {
    id: 'oecd-nea',
    category: 'standards-global',
    title: 'OECD Nuclear Energy Agency (NEA)',
    agency: 'OECD-NEA',
    url: 'https://www.oecd-nea.org/',
    summary: 'Multilateral nuclear safety research, CNRA/CSNI regulatory cooperation, SMR dashboard and Uranium Red Book.',
    tags: ['nea', 'oecd', 'cnra', 'csni', 'smr'],
  },
  {
    id: 'ans-standards',
    category: 'standards-global',
    title: 'American Nuclear Society (ANS)',
    agency: 'ANS',
    url: 'https://www.ans.org/standards/',
    summary: 'Consensus nuclear engineering standards (ANSI/ANS), Nuclear Newswire and technical division publications.',
    tags: ['ans', 'standards', 'ansi', 'engineering'],
  },
  {
    id: 'epri-nuclear',
    category: 'standards-global',
    title: 'EPRI Nuclear Sector',
    agency: 'EPRI',
    url: 'https://www.epri.com/research/sectors/nuclear',
    summary: 'Industry R&D on materials aging, subsequent license renewal (SLR), flexible operations and advanced reactor deployment.',
    tags: ['epri', 'slr', 'aging', 'research', 'industry'],
  },
  {
    id: 'second-atomic-age',
    category: 'standards-global',
    title: 'The Second Atomic Age',
    agency: 'Independent',
    url: 'https://thesecondatomicage.com/',
    summary: 'Independent trackers for the US advanced-reactor buildout, DOE pilot criticality race, Janus program and fuel cycle.',
    tags: ['advanced reactors', 'buildout', 'trackers', 'criticality'],
  },
];
