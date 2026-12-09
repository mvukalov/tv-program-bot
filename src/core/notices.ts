import * as z from 'zod/mini';
import { TEXT } from './messages';

/**
 * Change notices for starred programmes (Phase 3). /ingest queues them (notices table), the every-minute cron
 * sends them. Stored as kind + JSON payload; the payload is validated when read back from D1.
 */

export type NoticeKind = 'moved' | 'vanished';

/** Same fields as ScheduleRef (src/core/messages.ts), which the notice texts take. */
const RefShape = { title: z.string(), channel: z.string(), start: z.number() };
const MovedPayloadSchema = z.object({ ...RefShape, newStart: z.number() });
const VanishedPayloadSchema = z.object(RefShape);

/** A starred programme MaxTV shifted by a few minutes: the star moved from `start` to `newStart`. */
export type MovedNotice = z.infer<typeof MovedPayloadSchema> & { kind: 'moved' };

/** A starred programme that left the schedule: the star and the row were removed. */
export type VanishedNotice = z.infer<typeof VanishedPayloadSchema> & { kind: 'vanished' };

export type Notice = MovedNotice | VanishedNotice;

/** The payload column: the notice without its kind (kind has its own column). */
export function noticePayload(notice: Notice): string {
  switch (notice.kind) {
    case 'moved':
      return JSON.stringify({
        title: notice.title,
        channel: notice.channel,
        start: notice.start,
        newStart: notice.newStart,
      });
    case 'vanished':
      return JSON.stringify({ title: notice.title, channel: notice.channel, start: notice.start });
    default: {
      const unreachable: never = notice;
      return unreachable;
    }
  }
}

/** Rebuilds a notice from its stored kind and payload, or null when either is not what noticePayload wrote. */
export function parseNotice(kind: string, payload: string): Notice | null {
  let json: unknown;
  try {
    json = JSON.parse(payload);
  } catch {
    // Not JSON: treated like any other malformed payload.
    return null;
  }
  if (kind === 'moved') {
    const r = MovedPayloadSchema.safeParse(json);
    return r.success ? { kind, ...r.data } : null;
  }
  if (kind === 'vanished') {
    const r = VanishedPayloadSchema.safeParse(json);
    return r.success ? { kind, ...r.data } : null;
  }
  return null;
}

export function noticeText(notice: Notice): string {
  switch (notice.kind) {
    case 'moved':
      return TEXT.moved(notice, notice.newStart);
    case 'vanished':
      return TEXT.vanished(notice);
    default: {
      const unreachable: never = notice;
      return unreachable;
    }
  }
}
