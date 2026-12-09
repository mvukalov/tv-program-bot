import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CRON_DIGEST, CRON_REMINDERS, cronTask } from '../src/worker/cron';

describe('cronTask', () => {
  it('maps each configured cron to its job', () => {
    expect(cronTask(CRON_DIGEST)).toBe('digest');
    expect(cronTask(CRON_REMINDERS)).toBe('reminders');
    expect(cronTask('*/5 * * * *')).toBeNull();
  });

  it('knows exactly the crons in wrangler.jsonc', () => {
    const wrangler = readFileSync(join(import.meta.dirname, '..', 'wrangler.jsonc'), 'utf8');
    const crons = /"crons":\s*(\[[^\]]*\])/.exec(wrangler)?.[1];
    expect(crons && JSON.parse(crons)).toEqual([CRON_DIGEST, CRON_REMINDERS]);
  });
});
