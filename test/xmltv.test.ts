import { describe, expect, it } from 'vitest';
import { parseXmltv, parseXmltvTime } from '../src/core/xmltv';
import { at } from './helpers';

describe('parseXmltvTime', () => {
  it('reads UTC timestamps', () => {
    expect(parseXmltvTime('20261207180000 +0000')).toBe(at('2026-12-07T18:00:00Z'));
  });
  it('applies non-zero offsets', () => {
    expect(parseXmltvTime('20261207190000 +0100')).toBe(at('2026-12-07T18:00:00Z'));
    expect(parseXmltvTime('20260701200000 +0200')).toBe(at('2026-07-01T18:00:00Z'));
  });
  it('rejects garbage', () => {
    expect(() => parseXmltvTime('2026-12-07')).toThrow();
  });
});

const SAMPLE = `<?xml version="1.0" encoding="UTF-8" ?><tv date="20261207">
<channel id="274913832105"><display-name>HRT 1</display-name></channel>
<channel id="276770344331"><display-name>HRT 2</display-name></channel>
<programme start="20261207191200 +0000" stop="20261207200300 +0000" channel="274913832105"><title lang="hr">Povijest &amp; hrana</title><desc lang="hr">Opis.</desc><category lang="hr">Dokumentarni</category><category lang="hr">Kulinarski</category><episode-num system="xmltv_ns">0.2.</episode-num></programme>
<programme start="20261207201500 +0000" stop="20261207211000 +0000" channel="276770344331"><title lang="hr">1984</title></programme>
</tv>`;

describe('parseXmltv', () => {
  const [first, second] = parseXmltv(SAMPLE);

  it('maps channels, titles, categories and descriptions', () => {
    expect(first).toMatchObject({
      id: `274913832105@${at('2026-12-07T19:12:00Z')}`,
      channelId: '274913832105',
      channel: 'HRT 1',
      title: 'Povijest & hrana',
      desc: 'Opis.',
      categories: ['Dokumentarni', 'Kulinarski'],
      start: at('2026-12-07T19:12:00Z'),
      stop: at('2026-12-07T20:03:00Z'),
    });
  });

  it('keeps numeric titles as text and handles missing desc/category', () => {
    expect(second).toMatchObject({ channel: 'HRT 2', title: '1984', desc: '', categories: [] });
  });

  it('throws on non-XMLTV input', () => {
    expect(() => parseXmltv('<html></html>')).toThrow(/XMLTV/);
  });
});
