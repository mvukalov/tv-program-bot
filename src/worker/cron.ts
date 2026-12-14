/** Cron strings exactly as in wrangler.jsonc `triggers.crons`; `controller.cron` carries the one that fired. */
export const CRON_HOURLY = '0 * * * *';
export const CRON_REMINDERS = '* * * * *';

export type CronTask = 'hourly' | 'reminders';

/** Which job a scheduled event runs, or null for a cron this Worker does not know. */
export function cronTask(cron: string): CronTask | null {
  switch (cron) {
    case CRON_HOURLY:
      return 'hourly';
    case CRON_REMINDERS:
      return 'reminders';
    default:
      return null;
  }
}
