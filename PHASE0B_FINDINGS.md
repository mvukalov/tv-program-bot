# Phase 0b findings: HRT 3 and GitHub Actions

Run on Mon 7 Dec 2026, around 20:00 CET. Source: iptv-org/epg grabber, site `mojmaxtv.hrvatskitelekom.hr` (see `PHASE0_FINDINGS.md` for the base facts).

## Verdict

**Gate passed. Phase 1 can use GitHub Actions to run the grabber.** HRT 3 has complete data and fits the documentary rule. The MaxTV API answered a GitHub-hosted runner the same way it answers a home IP.

One caveat stays open: the descriptions endpoint is not yet proven from GitHub (see Goal 2). Phase 1 should log the description share and alert when it drops.

## Goal 1: HRT 3 (site_id `276771368111`)

One local 7-day run for HRT 1, 2 and 3 together: 21 channel-days in 61 s, no errors and no rate limiting.

| Channel | Unique programmes per day | With description | With category | Median duration | `Dokumentarni` (7 days) | Documentaries, Mon–Fri 16:00–23:59 |
|---|---|---|---|---|---|---|
| HRT 1 | 33–38 | 99% | 98% | 35 min | 27 | 8 |
| HRT 2 | 24–29 | 95% | 98% | 50 min | 33 | 8 |
| **HRT 3** | **68–72** | **100%** | **98%** | **8 min** | **77** | **8** |

Notes:
- HRT 3 has real data for all 7 days. The same rules apply as for the other channels: UTC times, and duplicates across 3-hour blocks (544 raw entries, 497 unique).
- Daytime HRT 3 is mostly children's and animated programming (`Animirani` 217, `Za djecu` 137), hence the 8-minute median. In the evening it shows documentaries, culture and music.
- HRT 3 documentaries in the window, as classified by the current `src/core/classify.ts` with the spec's seed lists: *Na rubu znanosti: Povijest umjetne inteligencije*, *Dugi vikendi s Michaelom Portillom* (3×), *Omiljena odredišta bogatih i slavnih*, *Izvanzemaljci: Ponovno otvoreni dosjei* (2×), *Spas za Veneciju*.

### Classification issues found (decision needed, no code changed)

1. **The 45-minute threshold splits a series.** *Dugi vikendi s Michaelom Portillom* is accepted at 45–46 min and rejected at 41–43 min. *Omiljena odredišta bogatih i slavnih*: accepted at 45 min, rejected at 43 min. The same series shows up in the digest on some days and not on others.
   - Options: lower the threshold to ~40 min, add these series to `ALWAYS_DOC`, or classify per series (any accepted episode → whole series).
2. **Documentary films are excluded as films.** *Comizi d'amore, film* has category `Film` and `Dokumentarni`. Rule 4 (film) runs before rule 5, so it is dropped. That follows the spec; it is listed here only so the decision is deliberate.
3. **Short HRT 3 items rejected, as intended:** *Fotografija u Hrvatskoj* (10–20 min), *Sa(n)jam knjige u Istri: Kronika* (33–36 min).

## Goal 2: GitHub Actions (data-center IP)

Workflow `.github/workflows/epg-probe.yml` (throwaway), private repo `mvukalov/tv-program-bot`, run 47897953087 on `ubuntu-latest`. It was started by one push of `feature/tv-docs-phase-0b`.

| | GitHub runner | Home IP (same evening) |
|---|---|---|
| HRT 1, Dec 7 (raw) | 44 | 44 |
| HRT 2, Dec 7 (raw) | 34 | 34 |
| HRT 3, Dec 7 (raw) | 79 | 79 |
| Grab time | 13 s for 1 day (grabber: 8 s) | 61 s for 7 days (no 1-day run for these 3 channels) |
| Errors / 429 / 403 / timeouts | 0 | 0 |
| Job result | success, 46 s in total | – |

- The schedule endpoint is **not blocked** from a GitHub-hosted runner.
- **Not proven:** the descriptions endpoint. The grabber calls it per programme and silently ignores failures, so a block would show up as missing `<desc>`, not as an error. This workflow counted only programmes, on purpose (no data in logs). Programme counts match the home run and the grab was as fast as at home, which suggests the details calls went through, but that is indirect evidence.
- **Recommendation for Phase 1:** the real ingest workflow logs the description share per channel (a number only) and fails or warns when it falls below ~80%. This needs no extra probe run.
- The run used ~1 Actions minute of the private repo's monthly free allowance. A daily 7-day grab for 3 channels (~1 min) fits easily.

## Request volume of this phase

- Local: one 7-day run for 3 channels (~56 schedule + ~1,100 details requests).
- GitHub: one 1-day run for 3 channels (~8 schedule + ~160 details requests).
- No repeated runs.

## Decisions (Martin, 7 Dec 2026), recorded in the spec

1. *Dugi vikendi s Michaelom Portillom* added to the `ALWAYS_DOC` seed. The threshold stays 45 min.
2. Documentary films: the data was checked. Only *Comizi d'amore, film* carries both `Film` and `Dokumentarni`. Rule 4 now applies only when `Dokumentarni` is absent, so a programme with both labels is a documentary. *Filmovi Jeana Eustachea: Broj nula, film* has only `Film` (its description says "Dokumentarni") and stays a film. Most documentary films are labelled only `Dokumentarni` with a title such as "…, dokumentarni film". Rule 4 does not match them ("dokumentarni film" does not end with ", film"), so they were never affected.
3. Phase 1 requirement added: the ingest workflow logs the description share per channel and emits a warning below 90%.
4. `.github/workflows/epg-probe.yml` deleted before merge.
