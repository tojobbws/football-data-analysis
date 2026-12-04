# Featured list v7 as a shadow: underdog or level, not ahead on form

Status: accepted by the owner on 2026-12-03 as a **shadow only**. List version `featured-ai-v7`. Visitors keep seeing `featured-ai-v6` (ADR 0029). No migration.

Update 2026-12-04: ADR 0032 (draft) puts `featured-ai-v8` in front of visitors in place of v6, so the pick days v7 is compared with v6 on stop at that switch. The owner decides whether to re-base, end or keep this shadow.

## Context

The owner asked which inputs cause the คู่น่าจับตา misses. The diagnosis is in `docs/research/featured-miss-drivers-2026-12-03.md`, with the scripts `featured-miss-drivers.ts`, `featured-v7-sanity.ts` and `featured-v7-replay.ts` under `scripts/research/`. It covered 520 settled DAILY Hybrid AI picks over 24 pick days, 80 of them listed.

What it found:

- **Backing the side with the better recent form earned nothing over the price.** Two measures, high tertile against low:
  - goal difference over the last 10: 47.5% against 62.8%;
  - points over the last 5: 48.7% against 62.3%.

  The sign was the same before and after 23 Nov.
- **One group beat the price in both periods:** the AI's handicap picks on the side getting goals or level that were not ahead on form. They went 49-29 before 23 Nov (+10.7 pts) and 49-22 after (+16.4 pts).
- **The visible list leans the other way.** 64% of listed handicap picks were favourites, against 44% of unlisted ones. Listed favourites went 22-24.
- **The sanity check weakens the case:**
  - Every underdog or level side in the window beat its price by +2 to +5 pts, with intervals that cross zero.
  - The form condition alone, applied to every match, adds nothing.
  - The AI's picks in the group sat 7 to 14 pts above that blind baseline.
  - Their CLV was +0.76%, against +1.28% for favourites ahead on form, so the closing line does not back the lead.
- **The in-sample replay of v7 is not evidence.** It went 43-15 (72%) at a CLV of +0.1%, 2.7 picks a day, with 6 of 24 days empty. The gate was found on these same days.

So the gate is a hypothesis. It is measured beside v6 and not shown to visitors.

## Decision

- **`FEATURED_AI_V7`** = `FEATURED_AI_V6` plus three settings:
  - `gate: 'UNDERDOG_NOT_AHEAD'`
  - `allowOverUnder: false`
  - `shadow: true`
- **The gate (`underdogNotAhead`)** is fixed before any v7 list exists. A pick passes only if all four hold:
  - its market is `ASIAN_HANDICAP`;
  - the pick's own line is `>= 0` (it gets goals or is level);
  - both teams' points per game over the last 5, `(3·W + D) / matches` from the decision input's `last_5`, are known;
  - picked side minus opponent `<= 0.6` (`FORM_GAP_MAX`, compared with a 1e-9 tolerance so that 2.2 − 1.6 counts as 0.6).
- **A pick without the figures is out.** That covers a rules pick, a pick without a Hybrid AI decision, and a team with no stored match.
- **Everything else is ai-v6's:**
  - the MEDIUM-or-higher majority floor;
  - the scope;
  - the order: 3/3 agreement first, then confidence, priority leagues, data gaps, kick-off;
  - at most 5 a day, with no cap per league;
  - chosen once.

  A day with fewer qualifying picks gets a shorter list or none. The gate is never relaxed to fill the day.
- **The job.** `featured` runs ai-v6 and then ai-v7 in the same hourly run, at the same moment, from the same candidates.
  - A shadow list blocks only itself. It neither blocks nor is blocked by the visible list of its day.
  - `featuredDayMatches` now also returns the pick's selection and line, and both sides' `last_5` from the decision input.
- **Visibility.** Visitors cannot read v7 rows: migration 0068's policy lists versions up to ai-v6. The site, films and recap read ai-v6 only.

## Pre-registered review

The criteria are fixed on 2026-12-03, before the first v7 list. `scripts/research/featured-v7-shadow-report.ts` prints them.

- **When:** at 60 settled v7 picks, or 28 days after the first v7 list, whichever comes first. Same pick days as ai-v6 only.
- **Propose v7 for visitors only if all three hold:**
  - (a) v7's result against the market price minus v6's is at least +5 pts;
  - (b) v7's mean CLV is at least 0;
  - (c) H2 is not contradicted: on DAILY handicap picks from 30 Nov 2026, the underdog/level fair hit is not below the favourite's.
- **Otherwise** v7 stays shadow or is dropped.
- **Either way the change is an owner decision.** Nothing switches by itself.
- **Power.** At 60 picks the interval on the result against the market is about ±12 pts wide, so only a large lead can show.

## Consequences

- No change for visitors, films or `/performance` while the shadow runs.
- No visible v7 list on short days, because there is no visible v7 list at all.
- If v7 is ever made visible, it will be a new decision with its own switch day and a migration for the read policy.
