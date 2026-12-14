// The generated Worker types (D1Database) are global declarations, not a module, so they cannot be imported.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../src/worker/worker-configuration.d.ts" />
import { describe, expect, it, vi } from 'vitest';
import { toIngestProgramme, toProgrammeRow, type IngestRules } from '../src/core/ingest';
import { noticePayload, type Notice } from '../src/core/notices';
import type { Programme } from '../src/core/types';
import { ingest } from '../src/worker/ingest';
import { runReminders, type TelegramTarget } from '../src/worker/reminders';
import { upsertProgrammes } from '../src/worker/store';
import type { TelegramClient } from '../src/worker/telegramApi';
import { createTestD1, type TestD1 } from './d1Sqlite';
import { at, MIN, prog } from './helpers';

const CHAT_ID = 42;
const rules: IngestRules = {
  channels: ['HRT 1', 'HRT 2', 'HRT 3'],
  weekdays: [1, 2, 3, 4, 5],
  window: { startHour: 16, endHour: 24 },
  overrides: { alwaysDoc: [], alwaysShow: [] },
};

const HRT3 = { channel: 'HRT 3', channelId: '275' };
const title = 'Izvanzemaljci: Ponovno otvoreni dosjei';
// Thu 10 Dec 2026, 21:40 Zagreb.
const show = prog({ ...HRT3, title, start: '2026-12-10T20:40:00Z' });
const iso = (ms: number): string => new Date(ms).toISOString();

/** Fake Telegram: records texts; `failNext` makes the next sends throw. */
function fakeTelegram() {
  const sent: string[] = [];
  let failNext = 0;
  let built = 0;
  const api: TelegramClient = {
    sendMessage: async (chatId, text) => {
      expect(chatId).toBe(CHAT_ID);
      if (failNext > 0) {
        failNext--;
        throw new Error('network down');
      }
      sent.push(text);
      return sent.length;
    },
    editMessageText: async () => {
      throw new Error('not used');
    },
    answerCallbackQuery: async () => {
      throw new Error('not used');
    },
    deleteMessages: async () => {
      throw new Error('not used');
    },
  };
  const target: TelegramTarget = () => {
    built++;
    return { api, chatId: CHAT_ID };
  };
  return {
    sent,
    target,
    fail: (n: number) => {
      failNext = n;
    },
    built: () => built,
  };
}

async function seed(t: TestD1, programmes: Programme[], now = at('2026-12-08T06:00:00Z')): Promise<void> {
  await upsertProgrammes(
    t.db,
    programmes.map((p) => toProgrammeRow({ programme: p, kind: 'documentary' }, now)),
  );
}

function star(t: TestD1, id: string, createdAt: number, reminded: { h2?: number; m5?: number } = {}): void {
  t.sqlite
    .prepare('INSERT INTO starred (programme_id, created_at, reminded_2h_at, reminded_5m_at) VALUES (?, ?, ?, ?)')
    .run(id, iso(createdAt), reminded.h2 === undefined ? null : iso(reminded.h2), reminded.m5 === undefined ? null : iso(reminded.m5));
}

const starRow = (t: TestD1, id: string) =>
  t.sqlite.prepare('SELECT created_at, reminded_2h_at, reminded_5m_at FROM starred WHERE programme_id = ?').get(id);

function queueNotice(t: TestD1, notice: Notice, createdAt: number): void {
  t.sqlite
    .prepare('INSERT INTO notices (kind, payload, created_at) VALUES (?, ?, ?)')
    .run(notice.kind, noticePayload(notice), iso(createdAt));
}

/** Counts D1 calls: prepared statements, batches and single runs. */
function counting(db: D1Database) {
  const calls = { prepare: 0, batch: 0, run: 0 };
  const wrapped = {
    prepare: (sql: string) => {
      calls.prepare++;
      const stmt = db.prepare(sql);
      return Object.assign(Object.create(stmt) as D1PreparedStatement, {
        run: (...args: []) => {
          calls.run++;
          return stmt.run(...args);
        },
      });
    },
    batch: (stmts: D1PreparedStatement[]) => {
      calls.batch++;
      return db.batch(stmts);
    },
  } as unknown as D1Database;
  return { db: wrapped, calls };
}

describe('runReminders: idle minute', () => {
  it('does one batched read, builds no Telegram client and returns null', async () => {
    const t = createTestD1();
    await seed(t, [show]);
    star(t, show.id, show.start - 24 * 60 * MIN);
    const tg = fakeTelegram();
    const { db, calls } = counting(t.db);
    // 3 hours before: outside the 2 h 15 min lookahead.
    expect(await runReminders(db, tg.target, show.start - 180 * MIN)).toBeNull();
    expect(calls).toEqual({ prepare: 2, batch: 1, run: 0 });
    expect(tg.built()).toBe(0);
  });

  it('builds no client when the only starred row is not due yet', async () => {
    const t = createTestD1();
    await seed(t, [show]);
    star(t, show.id, show.start - 24 * 60 * MIN);
    const tg = fakeTelegram();
    expect(await runReminders(t.db, tg.target, show.start - 130 * MIN)).toBeNull();
    expect(tg.built()).toBe(0);
  });
});

describe('runReminders: reserve, send, release', () => {
  it('sends the 2-hour reminder once and records it', async () => {
    const t = createTestD1();
    await seed(t, [show]);
    star(t, show.id, show.start - 24 * 60 * MIN);
    const tg = fakeTelegram();
    const now = show.start - 120 * MIN;

    expect(await runReminders(t.db, tg.target, now)).toMatchObject({ reminders120: 1, reminders5: 0, failed: 0 });
    expect(tg.sent).toEqual(['⏰ Za 2 sata: 21:40 · HRT 3 · ' + title]);
    expect(t.sqlite.prepare('SELECT chat_id, telegram_message_id, kind, scope, keep FROM messages').all()).toEqual([
      { chat_id: CHAT_ID, telegram_message_id: 1, kind: 'other', scope: null, keep: 0 },
    ]);
    expect(starRow(t, show.id)).toMatchObject({ reminded_2h_at: iso(now), reminded_5m_at: null });

    expect(await runReminders(t.db, tg.target, now + MIN)).toBeNull();
    expect(tg.sent).toHaveLength(1);
  });

  it('releases the reservation when the send throws, and the next minute retries', async () => {
    const t = createTestD1();
    await seed(t, [show]);
    star(t, show.id, show.start - 24 * 60 * MIN);
    const tg = fakeTelegram();
    tg.fail(1);

    expect(await runReminders(t.db, tg.target, show.start - 120 * MIN)).toMatchObject({ reminders120: 0, failed: 1 });
    expect(starRow(t, show.id)).toMatchObject({ reminded_2h_at: null });

    expect(await runReminders(t.db, tg.target, show.start - 119 * MIN)).toMatchObject({ reminders120: 1, failed: 0 });
    expect(tg.sent).toHaveLength(1);
  });

  it('releases the reservation when the Telegram client cannot be built, and the next minute sends', async () => {
    const t = createTestD1();
    await seed(t, [show]);
    star(t, show.id, show.start - 24 * 60 * MIN);
    const broken: TelegramTarget = () => {
      throw new Error('TELEGRAM_BOT_TOKEN must be set');
    };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(await runReminders(t.db, broken, show.start - 120 * MIN)).toMatchObject({ reminders120: 0, failed: 1 });
    expect(starRow(t, show.id)).toMatchObject({ reminded_2h_at: null });
    expect(errors).toHaveBeenCalledWith('reminders: send failed: Error: TELEGRAM_BOT_TOKEN must be set');
    errors.mockRestore();

    const tg = fakeTelegram();
    expect(await runReminders(t.db, tg.target, show.start - 119 * MIN)).toMatchObject({ reminders120: 1, failed: 0 });
    expect(tg.sent).toEqual([`⏰ Za 2 sata: 21:40 · HRT 3 · ${title}`]);
    expect(starRow(t, show.id)).toMatchObject({ reminded_2h_at: iso(show.start - 119 * MIN) });
  });

  it('does not send what another run already reserved', async () => {
    const t = createTestD1();
    await seed(t, [show]);
    star(t, show.id, show.start - 24 * 60 * MIN);
    const tg = fakeTelegram();
    // Another run reserves between this run's read and its UPDATE.
    const racing = {
      prepare: (sql: string) => t.db.prepare(sql),
      batch: async (stmts: D1PreparedStatement[]) => {
        const result = await t.db.batch(stmts);
        t.sqlite.prepare('UPDATE starred SET reminded_2h_at = ? WHERE programme_id = ?').run('other', show.id);
        return result;
      },
    } as unknown as D1Database;
    expect(await runReminders(racing, tg.target, show.start - 120 * MIN)).toMatchObject({ reminders120: 0, failed: 0 });
    expect(tg.sent).toEqual([]);
  });

  it('starred less than 2 hours ahead: records the 2-hour reminder as skipped, sends only the 5-minute one', async () => {
    const t = createTestD1();
    await seed(t, [show]);
    star(t, show.id, show.start - 110 * MIN);
    const tg = fakeTelegram();

    expect(await runReminders(t.db, tg.target, show.start - 110 * MIN)).toMatchObject({
      reminders120: 0,
      remindersSkipped: 1,
    });
    expect(tg.sent).toEqual([]);
    expect(starRow(t, show.id)).toMatchObject({ reminded_2h_at: iso(show.start - 110 * MIN) });

    expect(await runReminders(t.db, tg.target, show.start - 5 * MIN)).toMatchObject({ reminders5: 1 });
    expect(tg.sent).toEqual(['⏰ Za 5 minuta: 21:40 · HRT 3 · ' + title]);
  });

  it('sends pending notices before reminders and skips one older than 24 hours', async () => {
    const t = createTestD1();
    await seed(t, [show]);
    star(t, show.id, show.start - 24 * 60 * MIN, { h2: show.start - 120 * MIN });
    const now = show.start - 5 * MIN;
    queueNotice(t, { kind: 'vanished', title: 'Staro', channel: 'HRT 1', start: show.start }, now - 25 * 60 * MIN);
    queueNotice(t, { kind: 'moved', title, channel: 'HRT 3', start: show.start - 2 * MIN, newStart: show.start }, now - 60 * MIN);
    const tg = fakeTelegram();

    expect(await runReminders(t.db, tg.target, now)).toMatchObject({ noticesSent: 1, noticesSkipped: 1, reminders5: 1 });
    expect(tg.sent).toEqual([
      `🔄 Termin pomaknut: ${title}, 21:38 → 21:40 (HRT 3). Zvjezdica je prebačena.`,
      `⏰ Za 5 minuta: 21:40 · HRT 3 · ${title}`,
    ]);
    expect(t.sqlite.prepare('SELECT count(*) AS n FROM notices WHERE sent_at IS NULL').get()).toEqual({ n: 0 });
  });

  it('releases a notice whose send throws', async () => {
    const t = createTestD1();
    const now = at('2026-12-10T12:00:00Z');
    queueNotice(t, { kind: 'vanished', title, channel: 'HRT 3', start: show.start }, now);
    const tg = fakeTelegram();
    tg.fail(1);
    expect(await runReminders(t.db, tg.target, now)).toMatchObject({ noticesSent: 0, failed: 1 });
    expect(await runReminders(t.db, tg.target, now + MIN)).toMatchObject({ noticesSent: 1 });
    expect(tg.sent).toHaveLength(1);
  });
});

describe('/ingest star sync, then reminders', () => {
  // Wed 9 Dec 2026, 06:00 UTC: the daily ingest the day before the programme.
  const ingestAt = at('2026-12-09T06:00:00Z');
  const neighbour = prog({ ...HRT3, title: 'Priroda', start: '2026-12-10T18:00:00Z' });

  it('moves the star to the shifted twin with its reminder state, and the 2-hour reminder is not repeated', async () => {
    const t = createTestD1();
    await seed(t, [show, neighbour]);
    const sentAt = show.start - 120 * MIN;
    star(t, show.id, show.start - 24 * 60 * MIN, { h2: sentAt });
    const twin = prog({ ...HRT3, title, start: '2026-12-10T20:42:00Z' });

    const result = await ingest(t.db, { programmes: [toIngestProgramme(neighbour), toIngestProgramme(twin)] }, rules, ingestAt);
    expect(result).toMatchObject({ ok: true, moved: 1, vanished: 0 });
    expect(starRow(t, twin.id)).toEqual({
      created_at: iso(show.start - 24 * 60 * MIN),
      reminded_2h_at: iso(sentAt),
      reminded_5m_at: null,
    });
    expect(starRow(t, show.id)).toBeUndefined();
    expect(t.sqlite.prepare('SELECT id FROM programmes WHERE id = ?').get(show.id)).toBeUndefined();

    const tg = fakeTelegram();
    expect(await runReminders(t.db, tg.target, ingestAt + MIN)).toMatchObject({ noticesSent: 1 });
    expect(tg.sent).toEqual([`🔄 Termin pomaknut: ${title}, 21:40 → 21:42 (HRT 3). Zvjezdica je prebačena.`]);
    // 1 h 59 min before the twin: the 2-hour reminder that went out for the old id must not come again.
    expect(await runReminders(t.db, tg.target, twin.start - 119 * MIN)).toBeNull();
    expect(await runReminders(t.db, tg.target, twin.start - 5 * MIN)).toMatchObject({ reminders5: 1 });
    expect(tg.sent).toHaveLength(2);
  });

  it('keeps the own star row of a twin that is already starred (INSERT OR IGNORE) and still moves the old star', async () => {
    const t = createTestD1();
    const twin = prog({ ...HRT3, title, start: '2026-12-10T20:42:00Z' });
    await seed(t, [show, neighbour, twin]);
    star(t, show.id, show.start - 24 * 60 * MIN, { h2: show.start - 120 * MIN });
    const twinStarredAt = ingestAt - 60 * MIN;
    star(t, twin.id, twinStarredAt);

    const result = await ingest(t.db, { programmes: [toIngestProgramme(neighbour), toIngestProgramme(twin)] }, rules, ingestAt);
    expect(result).toMatchObject({ ok: true, moved: 1, vanished: 0 });
    expect(starRow(t, twin.id)).toEqual({ created_at: iso(twinStarredAt), reminded_2h_at: null, reminded_5m_at: null });
    expect(starRow(t, show.id)).toBeUndefined();
    expect(t.sqlite.prepare('SELECT count(*) AS n FROM starred').get()).toEqual({ n: 1 });
    expect(t.sqlite.prepare('SELECT id FROM programmes WHERE id = ?').get(show.id)).toBeUndefined();
    expect(t.sqlite.prepare("SELECT count(*) AS n FROM notices WHERE kind = 'moved'").get()).toEqual({ n: 1 });
  });

  it('removes a vanished star and its row and queues a notice', async () => {
    const t = createTestD1();
    await seed(t, [show, neighbour]);
    star(t, show.id, show.start - 24 * 60 * MIN);

    const result = await ingest(t.db, { programmes: [toIngestProgramme(neighbour)] }, rules, ingestAt);
    expect(result).toMatchObject({ ok: true, moved: 0, vanished: 1 });
    expect(starRow(t, show.id)).toBeUndefined();
    expect(t.sqlite.prepare('SELECT id FROM programmes WHERE id = ?').get(show.id)).toBeUndefined();

    const tg = fakeTelegram();
    await runReminders(t.db, tg.target, ingestAt + MIN);
    expect(tg.sent).toEqual([`⚠️ Maknuto iz rasporeda: ${title} (HRT 3, 21:40). Zvjezdica je uklonjena.`]);
  });

  it('changes nothing and queues nothing when the share guard skips the pair', async () => {
    const t = createTestD1();
    const day = Array.from({ length: 6 }, (_, i) => prog({ ...HRT3, title: `Emisija ${i}`, start: `2026-12-10T${15 + i}:00:00Z` }));
    await seed(t, [...day, show]);
    star(t, show.id, show.start - 24 * 60 * MIN);

    const result = await ingest(t.db, { programmes: [toIngestProgramme(day[0]!)] }, rules, ingestAt);
    expect(result).toMatchObject({ ok: true, moved: 0, vanished: 0, pruneSkipped: ['HRT 3 2026-12-10'] });
    expect(starRow(t, show.id)).toBeDefined();
    expect(t.sqlite.prepare('SELECT count(*) AS n FROM notices').get()).toEqual({ n: 0 });
  });
});
