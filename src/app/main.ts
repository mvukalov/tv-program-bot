import { readFileSync } from 'node:fs';
import { Bot, InlineKeyboard } from 'grammy';
import { dedupe } from '../core/dedupe';
import { digestDays, selectForDay, type DigestOptions } from '../core/digest';
import {
  buildDayMessage,
  buildStarredList,
  formatReminder,
  idsFromKeyboard,
  parseStarCallback,
  STARRED_MARKER,
  type KeyboardButton,
} from '../core/messages';
import { selectReminders, type StarEntry } from '../core/reminders';
import { dayKeyOf, formatShortDate, formatTime } from '../core/time';
import type { Programme } from '../core/types';
import { parseXmltv } from '../core/xmltv';
import { makeClock } from './clock';
import { loadBotConfig, loadEnv } from './config';
import { StateStore } from './state';

const env = loadEnv(process.env);
const config = loadBotConfig(env.BOT_CONFIG_PATH);
const now = makeClock(env.FAKE_NOW);
const store = new StateStore(env.STATE_PATH);

const programmes = dedupe(parseXmltv(readFileSync(env.GUIDE_PATH, 'utf8')));
const byId = new Map(programmes.map((p) => [p.id, p] as const));

const digestOptions: DigestOptions = {
  daysAhead: config.daysAhead,
  weekdays: config.weekdays,
  window: { startHour: config.windowStartHour, endHour: config.windowEndHour },
  channels: config.channels,
  overrides: { alwaysDoc: config.alwaysDoc, alwaysShow: config.alwaysShow },
};

const describe = (ms: number): string => `${formatShortDate(ms)} ${formatTime(ms)}`;
const starredIds = (): Set<string> => new Set(Object.keys(store.state.stars));
const programmesFor = (ids: readonly string[]): Programme[] =>
  ids.flatMap((id) => {
    const p = byId.get(id);
    return p ? [p] : [];
  });
const toKeyboard = (rows: KeyboardButton[][]): InlineKeyboard | undefined =>
  rows.length > 0 ? InlineKeyboard.from(rows.map((r) => r.map((b) => InlineKeyboard.text(b.text, b.data)))) : undefined;

const bot = new Bot(env.TELEGRAM_BOT_TOKEN);

// Owner guard: before an owner exists only /start passes; afterwards only the owner's chat.
bot.use(async (ctx, next) => {
  const owner = store.state.ownerChatId;
  if (owner === null) {
    if (ctx.message?.text?.startsWith('/start')) await next();
    return;
  }
  if (ctx.chat?.id === owner) await next();
});

bot.command('start', async (ctx) => {
  if (store.state.ownerChatId === null) {
    store.state.ownerChatId = ctx.chat.id;
    store.save();
    console.log(`Owner set to chat ${ctx.chat.id}`);
  }
  await ctx.reply(
    `Bok! Tvoj chat id je ${ctx.chat.id} i spremljen je kao vlasnik bota.\n\n` +
      `/tjedan – dokumentarci za idućih ${config.daysAhead} dana\n/moji – označene emisije`,
  );
});

bot.command('tjedan', async (ctx) => {
  const t = now();
  const days = digestDays(t, digestOptions);
  if (days.length === 0) {
    await ctx.reply('Nijedan dan u idućem razdoblju ne prolazi filtar dana u tjednu (bot.config.json → weekdays).');
    return;
  }
  const starred = starredIds();
  for (const day of days) {
    const items = selectForDay(programmes, day, t, digestOptions);
    const msg = buildDayMessage(day.dayKey, items, starred, digestOptions.window, { toggle: false });
    const keyboard = toKeyboard(msg.keyboard);
    await ctx.reply(msg.text, keyboard ? { reply_markup: keyboard } : {});
  }
});

bot.callbackQuery(/^t:/, async (ctx) => {
  const id = parseStarCallback(ctx.callbackQuery.data);
  const programme = id ? byId.get(id) : undefined;
  // The message's own keyboard tells which programmes it lists, in message order.
  const listedIds = idsFromKeyboard(ctx.callbackQuery.message?.reply_markup?.inline_keyboard ?? []);
  if (!id || !programme || !listedIds.includes(id)) {
    await ctx.answerCallbackQuery({ text: 'Ova poruka je zastarjela. Pošalji /tjedan.' });
    return;
  }

  const t = now();
  let note: string;
  if (store.state.stars[id]) {
    delete store.state.stars[id];
    note = `Uklonjeno: ${programme.title}`;
  } else if (programme.start <= t) {
    await ctx.answerCallbackQuery({ text: 'Emisija je već počela.' });
    return;
  } else {
    store.state.stars[id] = { starredAt: t, handled: {} };
    note = `${STARRED_MARKER} Označeno: ${programme.title}`;
  }
  store.save();
  console.log(`${note} (${programme.channel}, ${describe(programme.start)})`);

  const msg = buildDayMessage(dayKeyOf(programme.start), programmesFor(listedIds), starredIds(), digestOptions.window, {
    toggle: false,
  });
  const keyboard = toKeyboard(msg.keyboard);
  await ctx.editMessageText(msg.text, keyboard ? { reply_markup: keyboard } : {});
  await ctx.answerCallbackQuery({ text: note });
});

bot.command('moji', async (ctx) => {
  await ctx.reply(buildStarredList(programmesFor(Object.keys(store.state.stars)), now()));
});

bot.catch((err) => console.error('Bot error:', err.error));

let ticking = false;
async function reminderTick(): Promise<void> {
  const owner = store.state.ownerChatId;
  if (ticking || owner === null) return;
  ticking = true;
  try {
    const entries: StarEntry[] = Object.entries(store.state.stars).map(([id, s]) => ({
      id,
      starredAt: s.starredAt,
      handled: s.handled,
    }));
    const decisions = selectReminders(entries, (id) => byId.get(id)?.start, now(), env.offsetsMin);
    let changed = false;
    for (const d of decisions) {
      const star = store.state.stars[d.id];
      const p = byId.get(d.id);
      if (!star || !p) continue;
      if (d.action === 'send') {
        try {
          await bot.api.sendMessage(owner, formatReminder(p, d.offsetMin));
        } catch (err) {
          console.error('Reminder not sent, will retry on the next check:', err);
          continue;
        }
        star.handled[String(d.offsetMin)] = 'sent';
        console.log(`Reminder ${d.offsetMin} min sent: ${p.title}`);
      } else {
        star.handled[String(d.offsetMin)] = 'skipped';
        console.log(`Reminder ${d.offsetMin} min skipped (${d.reason}): ${p.title}`);
      }
      changed = true;
    }
    if (changed) store.save();
  } finally {
    ticking = false;
  }
}

const timer = setInterval(() => void reminderTick(), config.checkIntervalSec * 1000);
const shutdown = (): void => {
  clearInterval(timer);
  void bot.stop();
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

await bot.api
  .setMyCommands([
    { command: 'tjedan', description: `Dokumentarci za idućih ${config.daysAhead} dana` },
    { command: 'moji', description: 'Moje označene emisije' },
  ])
  .catch((err: unknown) => console.warn('setMyCommands failed:', err));

console.log(
  `Guide: ${programmes.length} programmes from ${env.GUIDE_PATH}\n` +
    `Now: ${describe(now())} Europe/Zagreb${env.FAKE_NOW ? ` (FAKE_NOW=${env.FAKE_NOW})` : ''}\n` +
    `Reminder offsets: ${env.offsetsMin.join(', ')} min · check every ${config.checkIntervalSec} s\n` +
    `Owner chat: ${store.state.ownerChatId ?? 'not set yet – send /start'}`,
);

void reminderTick();
await bot.start({ onStart: (me) => console.log(`@${me.username} is running (long polling). Ctrl+C to stop.`) });
