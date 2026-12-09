import type { Kind } from '../core/classify';
import {
  fromIngestProgramme,
  IngestPayloadSchema,
  selectForIngest,
  toProgrammeRow,
  type IngestRules,
} from '../core/ingest';
import { planPrune, planStarChanges, pruneRange } from '../core/prune';
import {
  applyStarChanges,
  deleteUnstarred,
  META_LAST_INGEST_AT,
  setMeta,
  storedInRange,
  upsertProgrammes,
} from './store';

export type IngestResult =
  | {
      ok: true;
      received: number;
      stored: number;
      byKind: Record<Kind, number>;
      /** Stale rows deleted (sync by day). */
      pruned: number;
      /** (channel, day) pairs whose delete was skipped by the share guard, "<channel> <YYYY-MM-DD>". */
      pruneSkipped: string[];
      /** Starred programmes whose star moved to a shifted twin (a notice is queued for each). */
      moved: number;
      /** Starred programmes that left the schedule: star and row removed, a notice queued. */
      vanished: number;
    }
  | { ok: false; status: 400; error: string; issues: string[] };

/**
 * Validate, dedupe, apply rule 1, classify, upsert, then sync by day: delete stored rows of the payload's
 * (channel, Zagreb day) pairs that the payload no longer contains, never starred ones. Upcoming starred rows the
 * payload no longer contains move to a shifted twin or are removed, each with a queued notice (planStarChanges).
 * Idempotent: re-sending the same payload changes only updated_at and last_ingest_at.
 */
export async function ingest(db: D1Database, body: unknown, rules: IngestRules, now: number): Promise<IngestResult> {
  const parsed = IngestPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: 'invalid payload',
      // Paths and messages only, never the submitted values.
      issues: parsed.error.issues.slice(0, 10).map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  }

  const selected = selectForIngest(parsed.data.programmes.map(fromIngestProgramme), rules);
  await upsertProgrammes(
    db,
    selected.map((s) => toProgrammeRow(s, now)),
  );

  const programmes = selected.map((s) => s.programme);
  const range = pruneRange(programmes);
  let pruned = 0;
  let pruneSkipped: string[] = [];
  let moved = 0;
  let vanished = 0;
  if (range) {
    const stored = await storedInRange(db, range.from, range.to);
    const plan = planPrune(programmes, stored);
    pruned = await deleteUnstarred(db, plan.deleteIds);
    pruneSkipped = plan.skipped;
    const changes = planStarChanges(programmes, stored, plan.skipped, now);
    await applyStarChanges(db, changes.moves, changes.vanished, now);
    moved = changes.moves.length;
    vanished = changes.vanished.length;
    // An empty selection refreshes nothing, so only a payload with programmes counts as a fresh ingest.
    await setMeta(db, META_LAST_INGEST_AT, new Date(now).toISOString());
  }

  const byKind: Record<Kind, number> = { documentary: 0, film: 0, show: 0 };
  for (const s of selected) byKind[s.kind]++;
  return {
    ok: true,
    received: parsed.data.programmes.length,
    stored: selected.length,
    byKind,
    pruned,
    pruneSkipped,
    moved,
    vanished,
  };
}
