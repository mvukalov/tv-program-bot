/** Cron strings exactly as in wrangler.jsonc `triggers.crons`; `controller.cron` carries the one that fired. */
export const CRON_DIGEST = '0 * * * SUN';
export const CRON_REMINDERS = '* * * * *';

export type CronTask = 'digest' | 'reminders';

/** Which job a scheduled event runs, or null for a cron this Worker does not know. */
export function cronTask(cron: string): CronTask | null {
  switch (cron) {
    case CRON_DIGEST:
      return 'digest';
    case CRON_REMINDERS:
      return 'reminders';
    default:
      return null;
  }
}
