# Over/Under picks are shadow again

Status: accepted by the owner on 2026-12-03. Changes ADR 0020's amendment of 2026-11-15, which brought Over/Under back to publication.

## Context

The owner asked why คู่น่าจับตา misses so often. The diagnosis is in `docs/research/featured-miss-drivers-2026-12-03.md` and `scripts/research/featured-miss-drivers.ts`. It covered 520 settled DAILY Hybrid AI picks, v1.6–v2.1.1, over 24 pick days, with 95% intervals clustered by pick day.

The Over/Under picks were the clearest problem.

| Group | Won–lost | Fair hit | Against the market price |
|---|---|---|---|
| All Over/Under picks | 15-29 | 32.9% | −17.8 pts [−31.9, −3.7] |
| Before 23 Nov | 11-22 | | −18.0 |
| From 23 Nov | 4-7 | | −17.2 |
| OVER | 10-19 | | |
| UNDER | 5-10 | | |

The deficit is below the price in both periods and in both directions. ADR 0020's amendment had already named the risk: v1.6–v1.7 went 8-19-1. The fixes of v1.8–v1.9 did not change it.

## Decision

- `HYBRID_PUBLISHED_MARKETS` = `['ASIAN_HANDICAP']`. `hybridShadowReason('OVER_UNDER')` returns `'OVER_UNDER'` again. This is the rollback ADR 0020 named.
- The machinery of ADR 0019 does the rest:
  - The AI's Over/Under choice stays in `hybrid_decisions`, where `scripts/hybrid-shadow-report.ts` measures it.
  - Its round publishes a no-pick row (`NO_CLEAR_SIGNAL`) carrying `OU_SHADOW_SUMMARY_TH`.
  - Fog stays off the fan pages.
- The prompt does not change (ADR 0022: filters belong in code, not wording). The AI may still choose Over/Under. It is not pushed to a handicap choice instead.
- Over/Under picks already published stay as they are and are settled as usual.

## Consequences

- **Fewer published picks.** About 5% of DAILY decisions (46 of 845 in the window) get no published pick. Those matches have no pick in the featured list, previews, pick notes or films.
- **Return condition.** Over/Under may come back only with a new decision, after the shadow decisions show at least market-level results on 30 settled decisions counted from 2026-12-03.
- **Deploy.** Workers only: no migration, no web change.
