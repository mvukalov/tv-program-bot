import { describe, expect, it } from 'vitest';
import { dedupe } from '../src/core/dedupe';
import { prog } from './helpers';

describe('dedupe', () => {
  it('collapses entries with the same channel and start, keeping the longer one', () => {
    const a = prog({ start: '2026-12-07T05:45:00Z', minutes: 195, title: 'Dobro jutro, Hrvatska' });
    const b = prog({ start: '2026-12-07T05:45:00Z', minutes: 196, title: 'Dobro jutro, Hrvatska' });
    const out = dedupe([a, b, a]);
    expect(out).toHaveLength(1);
    expect(out[0]?.stop).toBe(b.stop);
  });

  it('fills a missing description and merges categories from the other copy', () => {
    const a = prog({ start: '2026-12-07T20:00:00Z', desc: '', categories: ['Dokumentarni'] });
    const b = prog({ start: '2026-12-07T20:00:00Z', desc: 'Pravi opis', categories: ['Dokumentarni', 'Povijesni'] });
    const [only] = dedupe([a, b]);
    expect(only?.desc).toBe('Pravi opis');
    expect(only?.categories).toEqual(['Dokumentarni', 'Povijesni']);
  });

  it('keeps same start on different channels and sorts by start', () => {
    const late = prog({ start: '2026-12-07T21:00:00Z' });
    const hrt1 = prog({ start: '2026-12-07T20:00:00Z', channelId: '274913832105', channel: 'HRT 1' });
    const hrt2 = prog({ start: '2026-12-07T20:00:00Z' });
    expect(dedupe([late, hrt2, hrt1]).map((p) => p.channel)).toEqual(['HRT 1', 'HRT 2', 'HRT 2']);
  });
});
