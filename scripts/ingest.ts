/**
 * Runs in GitHub Actions after the EPG grabber: XMLTV -> rule 1 + classification -> JSON -> POST /ingest,
 * one POST per (channel, Europe/Zagreb day), sent one after another, day then channel (15 POSTs for 5 days and
 * 3 channels; keeps each Worker request under the free CPU limit). Stops at the first failed POST with exit code 1. Logs numbers only (counts, sizes), never EPG content or secrets.
 *
 * Usage: tsx scripts/ingest.ts <guide.xml>
 * Env: INGEST_URL, INGEST_SECRET (required unless DRY_RUN=1), WEEKDAYS (default "1,2,3,4,5"),
 *      DESC_SHARE_MIN (default 0.9), BOT_CONFIG_PATH (default bot.config.json).
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { BotConfigSchema, parseWeekdays } from '../src/core/config';
import {
  descriptionShares,
  groupByChannelDay,
  selectForIngest,
  toIngestProgramme,
  type ClassifiedProgramme,
  type IngestPayload,
} from '../src/core/ingest';
import { parseXmltv } from '../src/core/xmltv';

const emptyToUndefined = (v: unknown): unknown => (v === '' ? undefined : v);

const EnvSchema = z
  .object({
    DRY_RUN: z.preprocess(emptyToUndefined, z.enum(['0', '1']).default('0')),
    INGEST_URL: z.preprocess(emptyToUndefined, z.url().optional()),
    INGEST_SECRET: z.preprocess(emptyToUndefined, z.string().min(32).optional()),
    WEEKDAYS: z.preprocess(emptyToUndefined, z.string().default('1,2,3,4,5')),
    DESC_SHARE_MIN: z.preprocess(emptyToUndefined, z.coerce.number().min(0).max(1).default(0.9)),
    BOT_CONFIG_PATH: z.preprocess(emptyToUndefined, z.string().default('bot.config.json')),
  })
  .refine((e) => e.DRY_RUN === '1' || (e.INGEST_URL && e.INGEST_SECRET), {
    message: 'INGEST_URL and INGEST_SECRET (min 32 chars) are required unless DRY_RUN=1',
  });

/** The part of the Worker's 200 response the script reads. */
const StoredSchema = z.object({
  stored: z.number(),
  pruned: z.number().default(0),
  pruneSkipped: z.array(z.string()).default([]),
});

const POST_TIMEOUT_MS = 60_000;

type KindCounts = { documentary: number; film: number; show: number };

function countKinds(items: readonly ClassifiedProgramme[]): KindCounts {
  const counts: KindCounts = { documentary: 0, film: 0, show: 0 };
  for (const s of items) counts[s.kind]++;
  return counts;
}

const kindsText = (c: KindCounts): string => `documentary ${c.documentary}, film ${c.film}, show ${c.show}`;

const pct = (share: number): string => `${(share * 100).toFixed(1)}%`;

async function main(): Promise<void> {
  const guidePath = process.argv[2];
  if (!guidePath) throw new Error('Usage: tsx scripts/ingest.ts <guide.xml>');

  const env = EnvSchema.parse(process.env);
  const config = BotConfigSchema.parse(JSON.parse(readFileSync(env.BOT_CONFIG_PATH, 'utf8')));
  const programmes = parseXmltv(readFileSync(guidePath, 'utf8'));

  // Description share per configured channel over the whole day, not just the window:
  // a blocked details endpoint shows up only as missing descriptions (Phase 0b).
  const shares = descriptionShares(programmes.filter((p) => config.channels.includes(p.channel)));
  for (const channel of config.channels) {
    const s = shares.find((x) => x.channel === channel);
    if (!s || s.total === 0) {
      console.log(`::warning::${channel}: no programmes in the guide`);
      continue;
    }
    console.log(`${channel}: ${s.withDesc}/${s.total} programmes with a description (${pct(s.share)})`);
    if (s.share < env.DESC_SHARE_MIN) {
      console.log(
        `::warning::${channel}: only ${pct(s.share)} of programmes have a description (threshold ${pct(env.DESC_SHARE_MIN)}). ` +
          'The MaxTV details endpoint may be failing.',
      );
    }
  }

  const selected = selectForIngest(programmes, {
    channels: config.channels,
    weekdays: parseWeekdays(env.WEEKDAYS),
    window: { startHour: config.windowStartHour, endHour: config.windowEndHour },
    overrides: { alwaysDoc: config.alwaysDoc, alwaysShow: config.alwaysShow },
  });
  console.log(`Parsed ${programmes.length} entries; ${selected.length} pass rule 1 (${kindsText(countKinds(selected))})`);

  if (selected.length === 0) {
    // Nothing would be stored; an empty guide usually means the grab failed.
    throw new Error('No programmes pass rule 1; not posting. Check the grabber output.');
  }

  // One POST per (channel, Zagreb day), sequentially, day then channel: small requests keep the Worker's
  // cold start under the Workers Free CPU limit. The first failure stops the run (exit 1).
  const batches = groupByChannelDay(selected);
  let stored = 0;
  let pruned = 0;
  for (const [i, batch] of batches.entries()) {
    const payload: IngestPayload = { programmes: batch.items.map((s) => toIngestProgramme(s.programme)) };
    const body = JSON.stringify(payload);
    const label = `${batch.dayKey} ${batch.channel} (${i + 1}/${batches.length})`;
    const summary = `${label}: ${batch.items.length} programmes (${kindsText(countKinds(batch.items))}), ${body.length} bytes`;

    if (env.DRY_RUN === '1') {
      console.log(`${summary} -> not posted (DRY_RUN=1)`);
      continue;
    }

    let res: Response;
    try {
      res = await fetch(env.INGEST_URL ?? '', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.INGEST_SECRET ?? ''}` },
        body,
        signal: AbortSignal.timeout(POST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new Error(
        `POST /ingest failed for ${label}, ${batch.items.length} programmes: ${err instanceof Error ? err.message : String(err)}. ` +
          `${i} of ${batches.length} batches were sent; stopping.`,
      );
    }
    // The Worker answers with counts or validation issue paths only, no EPG data.
    const text = await res.text();
    if (!res.ok) {
      throw new Error(
        `POST /ingest failed for ${label}, ${batch.items.length} programmes: HTTP ${res.status} ${text.slice(0, 500)}. ` +
          `${i} of ${batches.length} batches were sent; stopping.`,
      );
    }
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // A 2xx without JSON is reported as "stored unknown" below; the data was accepted.
    }
    const counts = StoredSchema.safeParse(json);
    if (counts.success) {
      stored += counts.data.stored;
      pruned += counts.data.pruned;
    }
    const countsText = counts.success ? `stored ${counts.data.stored}, pruned ${counts.data.pruned}` : 'stored unknown';
    console.log(`${summary} -> HTTP ${res.status}, ${countsText}`);
    for (const pair of counts.success ? counts.data.pruneSkipped : []) {
      console.log(`::warning::${pair}: prune skipped, payload has under half of the stored rows`);
    }
  }

  if (env.DRY_RUN === '1') {
    console.log(`DRY_RUN=1: ${batches.length} batches, ${selected.length} programmes, nothing posted.`);
  } else {
    console.log(`Sent ${batches.length}/${batches.length} batches, stored ${stored}, pruned ${pruned} programmes`);
  }
}

main().catch((err: unknown) => {
  console.log(`::error::${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
