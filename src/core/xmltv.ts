import { XMLParser } from 'fast-xml-parser';
import { programmeId, type Programme } from './types';

const XMLTV_TIME = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2}):?(\d{2}))?$/;

/** Parses an XMLTV timestamp ("20261207180000 +0000") into epoch ms. No offset means UTC. */
export function parseXmltvTime(value: string): number {
  const m = XMLTV_TIME.exec(value.trim());
  if (!m) throw new Error(`Invalid XMLTV time: "${value}"`);
  const n = (i: number): number => Number(m[i] ?? 0);
  const asUtc = Date.UTC(n(1), n(2) - 1, n(3), n(4), n(5), n(6));
  const offsetMin = (m[7] === '-' ? -1 : 1) * (n(8) * 60 + n(9));
  return asUtc - offsetMin * 60_000;
}

const ARRAY_PATHS = new Set([
  'tv.channel',
  'tv.channel.display-name',
  'tv.programme',
  'tv.programme.title',
  'tv.programme.desc',
  'tv.programme.category',
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  // Keep values as strings: a title like "1984" must not become a number.
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (_tag, jPath, _isLeaf, isAttribute) =>
    !isAttribute && typeof jPath === 'string' && ARRAY_PATHS.has(jPath),
});

type XmlNode = Record<string, unknown>;

const isNode = (v: unknown): v is XmlNode => typeof v === 'object' && v !== null;

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

function textOf(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  if (isNode(v)) return textOf(v['#text'] ?? '');
  return '';
}

function attrOf(v: unknown, name: string): string {
  if (!isNode(v)) return '';
  const value = v[`@_${name}`];
  return typeof value === 'string' ? value : '';
}

/** Parses an XMLTV document into programmes (not deduplicated, in document order). */
export function parseXmltv(xml: string): Programme[] {
  const doc: unknown = parser.parse(xml);
  const tv = isNode(doc) ? doc['tv'] : undefined;
  if (!isNode(tv)) throw new Error('Not an XMLTV document: missing <tv> root');

  const channelNames = new Map<string, string>();
  for (const ch of asList(tv['channel'])) {
    const id = attrOf(ch, 'id');
    if (!id || !isNode(ch)) continue;
    channelNames.set(id, textOf(asList(ch['display-name'])[0]) || id);
  }

  const programmes: Programme[] = [];
  for (const node of asList(tv['programme'])) {
    if (!isNode(node)) continue;
    const channelId = attrOf(node, 'channel');
    const startRaw = attrOf(node, 'start');
    if (!channelId || !startRaw) continue;
    const start = parseXmltvTime(startRaw);
    const stopRaw = attrOf(node, 'stop');
    programmes.push({
      id: programmeId(channelId, start),
      channelId,
      channel: channelNames.get(channelId) ?? channelId,
      title: textOf(asList(node['title'])[0]),
      desc: textOf(asList(node['desc'])[0]),
      categories: asList(node['category']).map(textOf).filter(Boolean),
      start,
      stop: stopRaw ? parseXmltvTime(stopRaw) : start,
    });
  }
  return programmes;
}
