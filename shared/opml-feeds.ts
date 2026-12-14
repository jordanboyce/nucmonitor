/**
 * Pure OPML 2.0 parser, serializer, and curated direct nuclear RSS starter pack.
 * Import-free so both browser custom-feeds and Node tests can use it directly.
 */

export interface OpmlFeedEntry {
  name: string;
  url: string;
  group?: string;
}

export interface OpmlPanelLike {
  title: string;
  sources: ReadonlyArray<{ name: string; url: string }>;
}

const MAX_NAME_LENGTH = 60;
const MAX_TITLE_LENGTH = 60;
const MAX_URL_LENGTH = 2048;

export const CURATED_NUCLEAR_STARTER_PACK: readonly OpmlFeedEntry[] = [
  { name: 'IAEA Official Top News', url: 'https://www.iaea.org/feeds/topnews', group: 'Nuclear Direct RSS' },
  { name: 'World Nuclear News', url: 'https://www.world-nuclear-news.org/rss', group: 'Nuclear Direct RSS' },
  { name: 'POWER Magazine Nuclear', url: 'https://www.powermag.com/category/nuclear/feed/', group: 'Nuclear Direct RSS' },
  { name: 'Bulletin of Atomic Scientists', url: 'https://thebulletin.org/feed/', group: 'Nuclear Direct RSS' },
  { name: 'EIA Today in Energy', url: 'https://www.eia.gov/rss/todayinenergy.xml', group: 'Nuclear Direct RSS' },
  { name: 'NRC Federal Register Filings', url: 'https://www.federalregister.gov/api/v1/documents.rss?conditions%5Bagencies%5D%5B%5D=nuclear-regulatory-commission', group: 'Nuclear Direct RSS' },
];

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function unescapeXmlAttr(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function normalizePublicFeedUrl(rawInput: string): string | null {
  const raw = rawInput.trim();
  if (!raw || raw.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes('.') || host.includes(':') || /^\d+$/.test(host.split('.').pop() ?? '')) return null;
  url.hash = '';
  return url.toString();
}

/** Pure OPML 2.0 parser extracting `<outline xmlUrl="...">` feeds. */
export function parseOpmlFeeds(xml: string): OpmlFeedEntry[] {
  const out: OpmlFeedEntry[] = [];
  const seen = new Set<string>();
  const outlineRe = /<outline\b([^>]*)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = outlineRe.exec(xml)) !== null) {
    const attrs = match[1] ?? '';
    const readAttr = (attrName: string): string => {
      const m = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);
      return unescapeXmlAttr((m?.[1] ?? m?.[2] ?? '').trim());
    };
    const rawUrl = readAttr('xmlUrl');
    if (!rawUrl) continue;
    const url = normalizePublicFeedUrl(rawUrl);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = readAttr('title') || readAttr('text');
    let fallbackName = url;
    try { fallbackName = new URL(url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    out.push({
      name: cleanText(title || fallbackName, MAX_NAME_LENGTH) || fallbackName,
      url,
      group: cleanText(readAttr('category'), MAX_TITLE_LENGTH) || undefined,
    });
  }
  return out;
}

/** Serialize custom feed panels into a portable OPML 2.0 XML document. */
export function exportCustomFeedsOpml(panels: readonly OpmlPanelLike[]): string {
  const created = new Date().toUTCString();
  const body = panels.map((panel) => {
    const children = panel.sources.map((src) =>
      `      <outline type="rss" text="${escapeXmlAttr(src.name)}" title="${escapeXmlAttr(src.name)}" xmlUrl="${escapeXmlAttr(src.url)}" />`,
    ).join('\n');
    return `    <outline text="${escapeXmlAttr(panel.title)}" title="${escapeXmlAttr(panel.title)}">\n${children}\n    </outline>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head>\n    <title>NucMonitor Custom Feeds</title>\n    <dateCreated>${escapeXmlAttr(created)}</dateCreated>\n  </head>\n  <body>\n${body}\n  </body>\n</opml>\n`;
}
