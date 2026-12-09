// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CRON_DIGEST, CRON_REMINDERS } from '../src/worker/cron';
import type { Bindings } from '../src/worker/env';

vi.mock('../src/worker/digest', () => ({
  runDigest: vi.fn(async () => ({ sent: 0, heldBack: 0, warned: false })),
}));
vi.mock('../src/worker/reminders', () => ({
  runReminders: vi.fn(async () => null),
  formatReminderRun: vi.fn(() => ''),
}));

const { runDigest } = await import('../src/worker/digest');
const { runReminders } = await import('../src/worker/reminders');
const worker = (await import('../src/worker/index')).default;

// Fake values in the right shape; nothing here talks to Telegram or D1 (both jobs are mocked).
const bindings = {
  DB: {} as D1Database,
  WEEKDAYS: '1,2,3,4,5',
  TELEGRAM_BOT_TOKEN: `123456:${'a'.repeat(35)}`,
  TELEGRAM_WEBHOOK_SECRET: 'b'.repeat(40),
  TELEGRAM_CHAT_ID: '1',
  INGEST_SECRET: 'c'.repeat(40),
} as unknown as Bindings;

/** Runs scheduled() for one cron and waits for everything it handed to waitUntil. */
async function fire(cron: string): Promise<number> {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => {} };
  const controller = { cron, scheduledTime: Date.now(), noRetry: () => {} };
  await worker.scheduled(controller as ScheduledController, bindings, ctx as unknown as ExecutionContext);
  await Promise.all(pending);
  return pending.length;
}

describe('scheduled() dispatch', () => {
  beforeEach(() => {
    vi.mocked(runDigest).mockClear();
    vi.mocked(runReminders).mockClear();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('runs the digest for the Sunday cron', async () => {
    expect(await fire(CRON_DIGEST)).toBe(1);
    expect(runDigest).toHaveBeenCalledOnce();
    expect(runReminders).not.toHaveBeenCalled();
  });

  it('runs the reminders for the every-minute cron', async () => {
    expect(await fire(CRON_REMINDERS)).toBe(1);
    expect(runReminders).toHaveBeenCalledOnce();
    expect(runDigest).not.toHaveBeenCalled();
  });

  it('only warns for an unknown cron and runs nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await fire('*/5 * * * *')).toBe(0);
    expect(warn).toHaveBeenCalledWith('scheduled: unknown cron "*/5 * * * *"');
    expect(runDigest).not.toHaveBeenCalled();
    expect(runReminders).not.toHaveBeenCalled();
  });
});
