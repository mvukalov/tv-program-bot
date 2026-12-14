// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CRON_HOURLY, CRON_REMINDERS } from '../src/worker/cron';
import type { Bindings } from '../src/worker/env';
import { at } from './helpers';

vi.mock('../src/worker/digest', () => ({
  runDigest: vi.fn(async () => ({ sent: 0, heldBack: 0, warned: false })),
}));
vi.mock('../src/worker/cleanup', () => ({
  runCleanup: vi.fn(async () => ({ deleted: 0, failed: 0, expired: 0 })),
}));
vi.mock('../src/worker/reminders', () => ({
  runReminders: vi.fn(async () => null),
  formatReminderRun: vi.fn(() => ''),
}));

const { runDigest } = await import('../src/worker/digest');
const { runCleanup } = await import('../src/worker/cleanup');
const { runReminders } = await import('../src/worker/reminders');
const worker = (await import('../src/worker/index')).default;

// Fake values in the right shape; nothing here talks to Telegram or D1 (the jobs are mocked).
const bindings = {
  DB: {} as D1Database,
  WEEKDAYS: '1,2,3,4,5',
  TELEGRAM_BOT_TOKEN: `123456:${'a'.repeat(35)}`,
  TELEGRAM_WEBHOOK_SECRET: 'b'.repeat(40),
  TELEGRAM_CHAT_ID: '1',
  INGEST_SECRET: 'c'.repeat(40),
} as unknown as Bindings;

/** Runs scheduled() for one cron and waits for everything it handed to waitUntil. */
async function fire(cron: string, scheduledTime = Date.now(), env = bindings): Promise<number> {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => {} };
  const controller = { cron, scheduledTime, noRetry: () => {} };
  await worker.scheduled(controller as ScheduledController, env, ctx as unknown as ExecutionContext);
  await Promise.all(pending);
  return pending.length;
}

describe('scheduled() dispatch', () => {
  beforeEach(() => {
    vi.mocked(runDigest).mockClear();
    vi.mocked(runReminders).mockClear();
    vi.mocked(runCleanup).mockClear();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('hourly cron: the digest on Sunday from 19:00 Zagreb time', async () => {
    expect(await fire(CRON_HOURLY, at('2026-12-13T18:00:00Z'))).toBe(1);
    expect(runDigest).toHaveBeenCalledOnce();
    expect(runCleanup).not.toHaveBeenCalled();
    expect(runReminders).not.toHaveBeenCalled();
  });

  it('hourly cron: the cleanup at midnight Zagreb time', async () => {
    expect(await fire(CRON_HOURLY, at('2026-12-13T23:00:00Z'))).toBe(1);
    expect(runCleanup).toHaveBeenCalledOnce();
    expect(runDigest).not.toHaveBeenCalled();
  });

  it('hourly cron: any other hour ends before reading the environment', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await fire(CRON_HOURLY, at('2026-12-14T18:00:00Z'), {} as Bindings)).toBe(0);
    expect(error).not.toHaveBeenCalled();
    expect(runDigest).not.toHaveBeenCalled();
    expect(runCleanup).not.toHaveBeenCalled();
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
