# Phase 0 findings: EPG data source

Run on Mon 7 Dec 2026, ~18:15 CET. Source: the iptv-org/epg grabber for `mojmaxtv.hrvatskitelekom.hr` (Hrvatski Telekom MaxTV, API `tv-hr-prod.yo-digital.com`), repo commit `e0acda6`.
Environment: Node v24.19.0 (repo needs `>=18.18.0`), git 2.39.5.
Files are in `_scratch/`: `my-channels.xml`, `out/guide-1d.xml`, `out/guide-7d.xml`, `out/run-7d.log`.

## Verdict: usable as the main source, with caveats

All six channels are present, with full-day schedules for 7 days, correct times and very good metadata. The caveats below are cheap to handle in the bot's import step. None of them blocks the plan.

## Setup notes

- Empty `xmltv_id` works. The grabber then uses `site_id` as the channel id in the output, so the fallback ids (`HRT1.hr`, etc.) were not needed.
- Command used: `npm run grab --- --channels=../my-channels.xml --output=... --days=N --delay=1000`

## a) Coverage

- **Horizon: today + 6 days (7 days in total).** On Monday, real data ran up to Sunday 13 Dec at ~03:00 the next morning. A probe of days +7 to +10 (8 schedule requests only) got HTTP 200, but each channel had only one placeholder block per 3-hour slot ("Opis nije dostupan"), with no real programmes. More than 7 days is not available.
- **Unknown:** whether the window rolls (always today + 6) or stops at the end of the calendar week (Sunday). This one run was on a Monday, so it cannot tell. It matters for the planned Sunday-evening suggestions. **To do:** on another weekday, run one schedule request for today + 6 and today + 7.
- Unique programmes per channel per local day (after removing duplicates, see below):

| Channel | Dec 7 | 8 | 9 | 10 | 11 | 12 | 13 |
|---|---|---|---|---|---|---|---|
| HRT 1 | 37 | 38 | 36 | 35 | 35 | 37 | 33 |
| HRT 2 | 27 | 28 | 29 | 29 | 24 | 25 | 24 |
| RTL | 24 | 31 | 30 | 30 | 28 | 23 | 26 |
| RTL 2 | 33 | 40 | 38 | 38 | 38 | 39 | 41 |
| Nova TV | 30 | 27 | 29 | 29 | 28 | 21 | 21 |
| Doma TV | 30 | 33 | 31 | 31 | 29 | 25 | 24 |

After sorting and removing duplicates there are no gaps within a channel.

## b) Metadata quality (1,290 unique programmes)

| Type | Count | With `<desc>` | With `<category>` | With `<episode-num>` |
|---|---|---|---|---|
| Movies (`Film` category or title ending ", film") | 70 | 99% | 100% | n/a |
| Series (`Serija`/`Telenovela` category or title ending ", serija") | 489 | 100% | 100% | 100% |
| Other (news, magazines, shows, sport) | 586 | 94% | 97% | 42% |
| Promo / teleshopping | 145 | 21% | 100% | 0% |
| **All** | 1,290 | 88% (97% without promo) | 99% | 57% |

- Categories are Croatian genre labels, for example `Serija`, `Film`, `Kriminalistički`, `Komedija`, `Informativni`, `Drama`, `Reality`. That is good enough to filter suggestions by genre.
- Many entries also have credits (director, actors), year, age rating and a poster `<image>`.

## c) Timezone and spot checks

- The API returns ISO UTC timestamps (`...Z`). The grabber writes `start`/`stop` as `YYYYMMDDhhmmss +0000`. Converting to `Europe/Zagreb` gives correct local times. The bot must convert explicitly and must not treat these as local times.
- Spot checks against the broadcasters' own schedules, viewed in a browser:

| MaxTV data (local time) | Broadcaster | Result |
|---|---|---|
| HRT 1, Mon 7 Dec, 19:00–20:12 "Dnevnik 2" (raw `20261207180000 +0000`) | raspored.hrt.hr: 19:00–20:12 Dnevnik 2 | Exact match |
| HRT 2, Mon 7 Dec, 21:10–23:25 "Čelična kandža, film" | raspored.hrt.hr: 21:10–23:25 "Željezna kandža" (2023) | Times match exactly. **The title differs.** |
| Nova TV, Mon 7 Dec, 19:00 Dnevnik → 20:20 PSK Potez prvaka → 20:25 Kumovi → 21:25 Slučajna obitelj → 22:20 Masterchef | novatv.dnevnik.hr programme widget | Order matches. Exact times could not be read from the widget. |

## d) Runtime, request volume, errors

| Run | Runtime | Approx. requests |
|---|---|---|
| 1 day | 15 s | ~8 schedule + ~226 details |
| 7 days | 1 min 45 s | ~56 schedule + ~1,550 details |
| Horizon probe | a few seconds | 8 schedule |

- Errors, timeouts, HTTP 429 or other rate limiting: none (0 in the logs).
- Most of the load is the details endpoint: one call per programme, and the grabber does not remove duplicates, so repeated series are fetched again. `--delay` and `--maxConnections` only affect the main request. The details calls go through `@ntlab/sfetch` with up to **25 parallel requests**, and the CLI cannot change that.

## Caveats the bot must handle

1. **Duplicates (17% of raw entries).** A programme that crosses a 3-hour block boundary comes back from both blocks: 265 of 1,555 entries. Remove duplicates by `(channel, start, title)`. A few overlapping near-duplicates remain (stop times 1 min apart, starts 1–4 min apart). Keep the longer one or merge them.
2. **Promo / teleshopping filler (~11%).** Examples: "TV izlog", "TV prodaja", "To je Voyo", "Kraj programa", mostly on RTL and RTL 2. Filter out the `Promo` category.
3. **Titles do not exactly match the broadcaster's.** Example: "Čelična kandža" vs "Željezna kandža". Titles also carry suffixes like ", film" and ", serija". To follow a show, normalise titles (strip the suffix, lowercase). Match series on the normalised title plus `episode-num`, not on the exact string.
4. **Only 7 days ahead, and maybe only to Sunday** (see a). Plan to refresh every day instead of once a week.
5. **Unofficial API.** Its key and app version are hard-coded in the grabber and can break without warning. Keep request volume low: one 7-day pull, then a daily pull of only the new day. If the bot uses its own client, lower details concurrency or cache by `program_id`.
6. **Schedules change at short notice.** Re-check a show's start time from a fresh pull shortly before sending its reminder.

## Fallback (if the API breaks)

- HRT 1 and HRT 2: raspored.hrt.hr. It has the same times and also episode metadata, but it renders with JavaScript, so it needs a browser or its internal API.
- Nova TV and Doma TV: the novatv.dnevnik.hr programme widget. The direct `/tv-program/` URL returned 404 or 403, so this would need scraping.
- RTL and RTL 2: not checked.
- Also check whether iptv-org/epg has another site that covers these channels and could serve as a second grabber source.
