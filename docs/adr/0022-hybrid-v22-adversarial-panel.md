# Hybrid AI v2.2-panel: three adversarial lenses instead of three identical answers (rejected)

Status: **Rejected (not adopted), 2026-11-24.**

- It never ran in production, and no database row was written.
- v2.1.1 stays the production version (ADR 0021), with v2.0 as its rollback.
- The experimental code was removed the same day. Revision 1 is in git history at `e99a189`. Revisions 2 and 3 were
  never committed and are described below.

## Outcome

Three read-only replays on stored DAILY inputs, all on gpt-6-luna, cost $1.16 in all.

| Run | Picks | Unanimous (3/3) | Lens picks (metrics / context / defender) | Cache (panel vs control) | Decision p50 |
|---|---|---|---|---|---|
| Rev 1, 60 matches, parallel | **0/60** | 0 | 2 / 0 / 1 | 24% vs 52% | 25 s vs 26 s |
| Rev 2, 15-match smoke, warm (1+2) | 4/15 | **0** | 8 / 4 / 1 | 17% vs 48% | **50 s** vs 27 s |
| Rev 3, 15-match smoke, parallel, 2 messages | 6/15 | 2 | 8 / 2 / **11** | ~25% vs 48% | **40 s** vs 27 s |

- **Rev 1:** each lens had its own scepticism stacked on the already market-sceptical v2.1.1 prompt, so every lens
  refused.
- **Rev 2:** only the defender kept its refusal rules. It treated routine pre-match gaps as traps, so no pick was
  unanimous.
- **Rev 3:** the defender's rules were rewritten to tell routine gaps from true traps.
  - One edit swung it to 11/15 picks, 10 of them favourites. One was Malawi v Egypt −2, despite xG from a single match
    and adverse market movement.
  - The panel agreed with the v2.1.1 control on 12/15 matches, ran 13 s slower and cost about 17% more.
  - The cache stayed at about 25%, the system prompt alone: parallel calls never shared the match data.
- **Guards:** INVALID was 0 in every run, and the number guard was never loosened.
- **CLV:** too few picks to read in any run.

## Takeaway

- **Prompts do not set a threshold reliably.** Natural-language wording cannot reliably control a pick threshold: the
  defender swung from 1/15 to 11/15 picks in one edit.
- **No gain over v2.1.1.** On the same OpenAI model the panel did not beat v2.1.1. At best it repeated its decisions,
  slower and at a higher cost.
- **Future filters belong in code.** Filtering or a stricter bar should use deterministic code gates or numeric
  thresholds that can be measured and tuned (the Decisions v2 approach), not another layer of prompt wording.
- **Read prompt experiments on large samples.** A prompt experiment should be judged on at least 60 decisions; a
  15-match smoke only checks that the mechanics work.

The sections below are the original design and the amendments, kept as the record.

## Problem

Since prompt v1.6 (ADR 0013) the Hybrid AI answers three times on the same input and a choice needs two of three. The
three answers are the same request, so they share the same blind spots. They are three draws of one opinion, not three
opinions. The v2.1.1 miss diagnosis of 23 Nov found one repeated pattern: favourites argued from table rank, with no
check against what the market already prices. Three identical calls cannot catch that, because each one makes the same
argument.

Reader value: a pick that survives a sceptic is easier to trust and to explain, and `/performance` should show whether
that holds. The measure is closing-line value (CLV) on the main line, read with its sample size, and never an edge
claim (market benchmark rules, 2026-10-19).

## Decision (experimental)

**A. Three lenses, one round.** `packages/ai/src/hybrid-panel.ts`, `HYBRID_PROMPT_VERSION_V22_PANEL` =
`hybrid-ai-v2.2-panel`. The three answers of a decision are asked in parallel, one per lens (`PANEL_ROLES`):

| Lens | Looks first at | Adversarial rule |
|---|---|---|
| `metrics` | npxG, xG difference, xPTS against points, shooting performance, goals prevented, opponent Elo, `vs_closing_market` | argue in `market_comparison_th` and `counter_evidence` why the main line may already price these numbers or why the sample is noisy; pick only when the underlying evidence over several matches clearly disagrees |
| `context` | injuries (season figures, absences share, recent starts), confirmed lineup, starters' workload, rest days, table stakes, two-legged tie, derby, neutral venue, `market.movement` | assume the movement has priced public team news; pick only when structural context or high-impact absences stay underpriced |
| `defender` | traps: small counts, red-card distortions, `data_quality.missing`, adverse movement, recent goals, H2H, the API prediction | the main lines are efficient and NO_PICK is the default; leave it only when performance and context converge on the same mispricing with no major counter-evidence |

Each lens text ends with a reminder that field names never appear in Thai text (`PLAIN_WORDS_RULE_V211`).

**B. Prompt.** `HYBRID_SYSTEM_PROMPT_V22_PANEL` is `HYBRID_SYSTEM_PROMPT_V211` plus one shared line: follow the
`[PANEL ROLE]` section at the end of the user message while still obeying every rule above (no new calculation, match
counts, plain Thai, allowed numbers, output format).

**C. Prompt caching.** All three calls send the same `instructions` and start the user message with
`userMessage(input)`, byte for byte. The lens text comes after it (`\n\n[PANEL ROLE]\n…`). The long prefix (system
prompt plus about 36k characters of match data, about 17k tokens) is therefore identical across the three calls and
across a feedback retry. Tests check this, and the replay's `--dry-run` checks it on every sampled input.

- Caveat: the three calls start at the same moment. OpenAI caches a prefix only once a request has been processed, so
  parallel calls may miss the cache. The replay measures the cached-token share. If it is low, staggering the calls a
  little or adding `prompt_cache_key` is the next step, but neither is in this version.

**D. Unchanged guards.** Everything except the prompt and the text a majority keeps is v2.1.1:

- `HYBRID_OUTPUT_SCHEMA`
- `validateHybridOutputV211`: the number guard, the match-count rule and the banned words
- `enforceCutoffV211` and `withAggregatesV21` through `prepareHybridInputV211`, the same input for all three lenses
- `retryFeedbackV21` and `HYBRID_MAX_ATTEMPTS` (2)
- `majorityVote` with `HYBRID_MAJORITY` = 2: two agreeing valid lenses decide; all three valid and split = NO_PICK; too
  few valid lenses = INVALID / REFUSED / ERROR, tried again next run
- market options, the publish job, and featured-ai-v4, which counts votes for the decision's side (3/3 before 2/3)

**E. Which text a majority keeps.** With lenses, `combineVotes` keeps the `output` and `summary_th` of the agreeing lens
first in `PANEL_TEXT_PRIORITY`: `defender`, then `metrics`, then `context`. So a 3/3 pick shows the most
market-sceptical explanation. Without lenses (v2.0, v2.1.1) the first agreeing answer is kept, as before.

**F. Storage, no migration.** Each vote in `hybrid_decisions.votes` (jsonb) gets two optional fields, `role` and
`model`. v2.0 and v2.1.1 votes are written exactly as before. `prompt_version` is `hybrid-ai-v2.2-panel`.

**G. Configuration.**

- `HYBRID_VERSION=v2.2-panel` selects it. The env schema accepts it; `hybridVersion()` still defaults to v2.1.1.
- It is OpenAI only, with no Claude fallback. The model of each lens is `OPENAI_PANEL_METRICS_MODEL`,
  `OPENAI_PANEL_CONTEXT_MODEL` or `OPENAI_PANEL_DEFENDER_MODEL`, falling back to `OPENAI_HYBRID_MODEL`, then
  `OPENAI_MODEL`.
- `OPENAI_PANEL_<ROLE>_EFFORT` sets `reasoning.effort` for that lens. When unset, nothing is sent and the model's
  default applies.
- These variables are not passed by `.github/workflows/sync.yml`. A live run would need them added there, and only
  after approval.

## Replay (read-only A/B)

`scripts/research/hybrid-v22-panel-replay.ts` writes nothing to the database. It uses the latest stored DAILY input of
each fixture that has kicked off, stored under v2.0 or v2.1.1 (262 from 16 Nov as of 24 Nov). A v2.0 input goes
through `prepareHybridInputV211`, as production would build it. Both arms get the identical input and options.

- **control:** v2.1.1, three identical calls
- **panel:** v2.2-panel, one call per lens

Both arms run the production `askOnce` and `combineVotes`. Flags: `--limit` (default 60), `--from`, `--to`, `--seed`
(a seeded shuffle, so a rerun takes the same fixtures), `--budget` (a hard cap in USD, default 5), `--dry-run` (no
call: the sample, the caching check and a cost estimate) and `--report-only`. Results go to
`reports/hybrid-v22-panel/`, and an interrupted run resumes from the cache.

It reports, for each arm:

- INVALID decisions and answers
- number-guard rejections per attempt
- NO_PICK rate and side distribution
- 3/3 against 2/3 picks
- CLV against `market_closing`: closing no-vig probability minus the decision's, same market, selection and line, in
  probability points with n and a 95% interval, overall and split by 3/3 and 2/3. A closing line that moved is counted
  apart, in or against the pick's favour.
- each lens's NO_PICK and pick counts
- cached-token share, estimated USD, and p50/p95 latency per call and per decision
- how often the two arms reach the same decision

Dry-run estimate for 60 decisions on gpt-6-luna: 360 first calls, about $0.6 at 50% cached and at most $1.8.

## Evaluation criteria (proposed, for the owner to confirm)

A first replay of 60 decisions is a screen, not a verdict: about 20–30 picks cannot measure CLV better than about ±3
points. Before any production change, v2.2-panel must meet all of these:

1. **Guards no weaker.** INVALID decisions no more than control. Number-guard rejections per attempt no higher than
   control's.
2. **CLV.** Mean CLV of panel picks at least control's, read with n and the interval. 3/3 picks should not have lower
   CLV than 2/3 picks; otherwise the featured-ai-v4 order (3/3 first) loses its meaning for the panel.
3. **Volume.** The defender makes NO_PICK the default, so fewer picks are expected. A pick rate far below control's
   (for example under half) needs the owner's judgement: fewer but better picks, or too few for คู่น่าจับตา.
4. **Cost and time.** Cost per decision at most 1.3× control's, and p95 decision time inside the 14:00–16:00 daily run
   budget (`DAILY_CONCURRENCY` 6).
5. **Reading the misses.** Read the panel's wrong picks the way the 23 Nov diagnosis did, not only the totals.

If the screen passes, the next step is a larger replay on all stored inputs or a live shadow, chosen by the owner.

## Consequences

- Production is unchanged. Nothing reads `hybrid-ai-v2.2-panel` unless `HYBRID_VERSION` is set to it.
- Switching production to the panel would start a new count. v2.1.1 is frozen until 100 settled picks and counted alone
  (ADR 0020 and its 21 Nov note), so panel picks would be counted apart by `prompt_version`, and the switch would
  postpone that review.
- The `publish-job` rounds schedule maps `HYBRID_VERSION=v2.2-panel` to its prompt version, so a published pick carries
  `hybrid-ai-v2.2-panel`.
- **Rollback (moot since the removal on 24 Nov):** `gh variable set HYBRID_VERSION --body v2.1.1` (or delete the variable). To remove the experiment, delete
  `hybrid-panel.ts` and its export, the `v2.2-panel` branch in `hybrid-job.ts` and `publish-job.ts`, and the enum value
  and `OPENAI_PANEL_*` variables in `env.ts`.

## Amendment, 24 Nov 2026: replay 1 result and revision 2

### Replay 1 (60 decisions, seed 22, gpt-6-luna, $0.91, parallel calls)

| Measure | control v2.1.1 | panel revision 1 |
|---|---|---|
| INVALID | 0/60 | 0/60 |
| Number-guard rejections | 1/182 attempts | 1/183 attempts |
| Picks | 33 (3/3: 22, 2/3: 11) | **0** |
| Lens picks (metrics / context / defender) | – | 2 / 0 / 1 of 60 |
| CLV (same line) | +0.23 pp [−0.42, +0.89], n 28 | – |
| Cached input tokens | 52% | 24% |
| Cost per decision | $0.0069 | $0.0082 |

- The guards held. The panel refused every match because each lens added its own refusal rule on top of the v2.1.1
  prompt, which already carries the market discipline.
- The control CLV interval spans zero: no evidence of an edge over the closing price, as in earlier benchmarks.
- The answer texts were not stored, so the lenses' reasons could not be read.
- Report: https://claude.ai/artifact/VuTa9v4WwuaRrrzTfihoPs

### Revision 2 (same label `hybrid-ai-v2.2-panel`, never published)

1. **Only the defender is a brake.**
   - `metrics` (Underlying Performance Specialist) and `context` (Availability, Workload & Game-State Specialist) name
     the single strongest option their evidence points to, or NO_PICK if it is genuinely balanced, with no refusal
     rule of their own.
   - `context` no longer assumes `market.movement` has priced the team news.
   - `defender` (Market Defender & Trap Checker) audits traps first and keeps a higher bar, but chooses the option
     when performance and context point the same way with no major trap.
   - The shared system line no longer mentions how sceptical a lens is.
2. **Prompt cache.**
   - Every lens call sends `prompt_cache_key` = `panelPromptCacheKey(input)`: one key per input, the same on retries.
   - `HYBRID_PANEL_MODE` (job) or `--panel-mode` (replay) chooses how the lenses are asked:
     - `warm` (default): `askVoters` asks `metrics` first, then starts `context` and `defender` as soon as its first
       call returns, so they can read the prefix it cached.
     - `parallel`: as in revision 1.
   - v2.0 and v2.1.1 still ask their three calls at once.
   - `warm` adds about one call's time (~20 s) to each decision. With `DAILY_CONCURRENCY` 6, a 100-match day takes about
     13 of the 15 budgeted minutes, and the rest waits for the next run.
   - The replay uses one model for every lens by default, since different models never share a cache.
3. **Replay output.**
   - `lenses.jsonl`: one line per decision and lens, with status, side, confidence, tokens, cached tokens (all calls and
     first call), latency, `summary_th` and `market_comparison_th`.
   - Stdout: a per-lens table (picks, NO_PICK, cached share, first calls with a cache hit).
   - Answers are cached by a hash of each arm's prompts, mode and models: revision 2 is asked again, while the
     unchanged control answers are reused.
4. **Next step.** A 15-decision smoke replay (`--limit 15`, a subset of the 60), to check a pick rate near 30–45% and
   the cache hit of `context` and `defender`, before any larger run. It needs the owner's approval.

### Smoke replay of revision 2 (15 decisions, a subset of the 60, warm mode, $0.125)

| Measure | control v2.1.1 | panel revision 2 |
|---|---|---|
| INVALID | 0/15 | 0/15 |
| Picks | 7 (3/3: 6, 2/3: 1) | 4 (3/3: 0, 2/3: 4) |
| Lens picks (metrics / context / defender) | – | 8 / 4 / 1 of 15 |
| Cached input tokens | 48% | 17% (metrics 0%, context and defender 24.9%) |
| Decision time p50 | 27 s | 50 s |

- The defender treated routine gaps as traps in almost every match: lineups not confirmed yet, red cards, a few
  missing xG values and adverse movement. With the defender out, a pick needs metrics and context to agree, so no pick
  is 3/3.
- Context and defender cached the same 24.9%, about the system prompt alone. The match-data prefix they shared with
  metrics was not reused while the role text sat in the same message. Metrics got 0% under a per-match key.

### Revision 3

1. **Defender.**
   - Routine pre-match conditions are not reasons for NO_PICK on their own:
     - lineups not confirmed yet
     - one or two matches of ten with a red card or missing xG or closing-line data; those matches are discounted
   - True traps are reasons for NO_PICK:
     1. an edge resting on finishing or goalkeeping luck that npxG and `vs_closing_market` do not support
     2. core data missing for the thesis
     3. strong adverse `market.movement` without compelling counter-evidence
     4. underlying performance and context contradicting each other
   - When both views point the same way and no true trap applies, the defender agrees and picks.
   - Metrics and context are unchanged since revision 2.
2. **Messages and cache.**
   - The role is now a second user message (`panelInput` = `[userMessage(input), panelRoleMessage(role)]`), so the
     match-data message is byte-identical for all three lenses. A retry keeps both messages and then appends the
     previous answer and the feedback.
   - Every panel call sends one constant `prompt_cache_key`, `hybrid-ai-v2.2-panel`, across all matches.
3. **Parallel again.**
   - The job always asks the three lenses at once (`askVoters`, default `parallel`), and `HYBRID_PANEL_MODE` is removed.
   - `--panel-mode warm` stays in the replay only.
4. **Next step.** The same 15-decision smoke replay, after the owner approves. It checks for:
   - defender picks near 4–6 of 15, and some 3/3 picks
   - total picks near 30–45%
   - a decision p50 near 27 s
   - metrics cache above 0%

### Smoke replay of revision 3 (the same 15, parallel, $0.124)

| Measure | control v2.1.1 | panel revision 3 |
|---|---|---|
| INVALID | 0/15 | 0/15 |
| Picks | 7 (3/3: 6, 2/3: 1) | 6 (3/3: 2, 2/3: 4) |
| Lens picks (metrics / context / defender) | – | 8 / 2 / **11** of 15 (the defender's: 10 favourites) |
| Same decision as control | – | 12/15 |
| Cached input tokens | 48% | 26% (metrics 23%, context 30%, defender 25%) |
| Decision time p50 / p95 | 27 / 38 s | 40 / 51 s |

- The defender swung from 1/15 to 11/15 picks and became the most favourite-leaning lens. It picks with thin data
  it names itself (Malawi v Egypt: xG from one match, adverse movement), which is the "favourite argued from the
  table" pattern of the 23 Nov miss diagnosis that the panel was meant to catch.
- Cache: the match-data message is still not shared between parallel calls. Every lens caches about the system prompt
  alone, which the constant key now gives metrics too.
- Each wording change swings a lens between extremes on 15 matches; tuning on samples this small fits the prompt to
  them. The panel now mostly repeats the control's decisions at higher cost and latency.

## Decision, 24 Nov 2026: rejected and removed

- The owner stopped the panel after the revision 3 smoke replay, then rejected it. The Outcome and Takeaway sections at
  the top record why.
- The experimental code was removed:
  - `packages/ai/src/hybrid-panel.ts` and its tests
  - the `v2.2-panel` path in `hybrid-job.ts` and `publish-job.ts`
  - the `OPENAI_PANEL_*` variables and the enum value in `env.ts`
  - `scripts/research/hybrid-v22-panel-replay.ts`
- These files are back to their state before the experiment (`4866fd3`).
- v2.1.1 keeps running until its review at 100 settled picks (ADR 0020).
- Replay outputs stay outside git in `reports/hybrid-v22-panel/`, with every lens's text in `lenses.jsonl`.
