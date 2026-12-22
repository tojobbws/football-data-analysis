/**
 * Known API-Football league ids. Always confirm with `npm run sync:leagues`
 * (the job stores whatever the API returns for each id).
 */
export const KNOWN_LEAGUES = {
  39: { name: 'Premier League', country: 'England' },
  140: { name: 'La Liga', country: 'Spain' },
  135: { name: 'Serie A', country: 'Italy' },
  78: { name: 'Bundesliga', country: 'Germany' },
  61: { name: 'Ligue 1', country: 'France' },
  296: { name: 'Thai League 1', country: 'Thailand' },
  5: { name: 'UEFA Nations League', country: 'World' },
  2: { name: 'UEFA Champions League', country: 'World' },
  3: { name: 'UEFA Europa League', country: 'World' },
  848: { name: 'UEFA Europa Conference League', country: 'World' },
  1129: { name: 'ASEAN Club Championship', country: 'World' },
  // added 2026-10-15 for the daily featured list (.scratch/daily-featured)
  40: { name: 'Championship', country: 'England' },
  88: { name: 'Eredivisie', country: 'Netherlands' },
  94: { name: 'Primeira Liga', country: 'Portugal' },
  144: { name: 'Jupiler Pro League', country: 'Belgium' },
  203: { name: 'Süper Lig', country: 'Turkey' },
  179: { name: 'Premiership', country: 'Scotland' },
  119: { name: 'Superliga', country: 'Denmark' },
  218: { name: 'Bundesliga', country: 'Austria' },
  207: { name: 'Super League', country: 'Switzerland' },
  103: { name: 'Eliteserien', country: 'Norway' },
  113: { name: 'Allsvenskan', country: 'Sweden' },
  292: { name: 'K League 1', country: 'South-Korea' },
  98: { name: 'J1 League', country: 'Japan' },
  253: { name: 'Major League Soccer', country: 'USA' },
  262: { name: 'Liga MX', country: 'Mexico' },
  128: { name: 'Liga Profesional Argentina', country: 'Argentina' },
  307: { name: 'Pro League', country: 'Saudi-Arabia' },
  188: { name: 'A-League', country: 'Australia' },
  // added 2026-10-16
  71: { name: 'Serie A', country: 'Brazil' },
  // added 2026-10-27: Carabao Cup (EFL Cup)
  48: { name: 'League Cup', country: 'England' },
  // added 2026-11-10: Copa del Rey (fixtures, results, live; out of every featured version so far)
  143: { name: 'Copa del Rey', country: 'Spain' },
  // added 2026-12-01: the other four big-five domestic cups (ADR 0027; featured-eligible from featured-ai-v5, ADR 0028)
  45: { name: 'FA Cup', country: 'England' },
  137: { name: 'Coppa Italia', country: 'Italy' },
  81: { name: 'DFB Pokal', country: 'Germany' },
  66: { name: 'Coupe de France', country: 'France' },
  // added 2026-12-22: Egyptian Premier League (ADR 0035): tracked, picks, featured-eligible (no injuries in the API)
  233: { name: 'Premier League', country: 'Egypt' },
  // added 2026-11-09: national-team competitions outside Europe (fixtures, results, live; no featured picks)
  536: { name: 'CONCACAF Nations League', country: 'World' },
  36: { name: 'Africa Cup of Nations - Qualification', country: 'World' },
  7: { name: 'Asian Cup', country: 'World' },
} as const satisfies Record<number, { name: string; country: string }>;

/**
 * Club cups whose teams come from different domestic leagues -> those domestic leagues.
 * computeProbabilities blends in the cross-league model (packages/analysis/cross-league.ts) for these;
 * `sync:support` keeps results of the domestic leagues that are not in TRACKED_LEAGUES fresh
 * (results only, never shown on the site). Brunei has no league in API-Football.
 */
const UEFA_DOMESTIC = [
  // tracked
  39, 140, 61, 78, 135, 207, 113, 179, 88, 103, 144, 94, 119, 203, 218,
  // support (results only)
  106, 345, 116, 172, 261, 286, 333, 362, 393, 408, 110, 164, 197, 244, 271, 310, 318, 327, 332, 371, 373, 383, 389, 419, 664,
  210, 283, 315, 329, 342, 355, 357, 365, 367, 312, 394, 404, 758,
] as const;

export const CROSS_LEAGUE_CUPS: Readonly<Record<number, readonly number[]>> = {
  // ASEAN Club Championship: TH, MY, SG, VN, ID, MM, KH, LA, PH
  1129: [296, 278, 368, 340, 274, 588, 410, 647, 765],
  // UEFA club cups: top divisions of the clubs that played them 2023-2026
  // (API-Football /leagues?team=ID for each of the 354 clubs, 2026-10-15)
  2: UEFA_DOMESTIC,
  3: UEFA_DOMESTIC,
  848: UEFA_DOMESTIC,
  // Carabao Cup (EFL Cup): the 92 clubs of the Premier League, Championship, League One and League Two
  48: [39, 40, 41, 42],
  // Copa del Rey: La Liga, Segunda, Primera Federación (2 groups), Segunda Federación (5) and Tercera Federación (18)
  // (API-Football /leagues?country=Spain, 2026-11-10). The regional amateur clubs of the early rounds have no league there.
  143: [140, 141, 435, 436, 875, 876, 877, 878, 879, 439, 440, 441, 442, 443, 444, 445, 446, 447, 448, 449, 450, 451, 452, 453, 454, 455, 456],
  // The four cups added 2026-12-01 (ADR 0027). Support leagues are down to the levels where API-Football lists the league
  // for 2026 (checked with /leagues?country=…); clubs below them are reached team by team (issue 06 of .scratch/domestic-cups).
  // FA Cup: Premier League down to National League and its North/South
  45: [39, 40, 41, 42, 43, 50, 51],
  // Coppa Italia: Serie A, Serie B and the three Serie C groups
  137: [135, 136, 138, 942, 943],
  // DFB-Pokal: Bundesliga, 2. Bundesliga, 3. Liga and the five Regionalligen
  81: [78, 79, 80, 83, 84, 85, 86, 87],
  // Coupe de France: Ligue 1, Ligue 2, Ligue 3 and the three National 2 groups (the API lists no National 3)
  66: [61, 62, 63, 67, 68, 69],
};

/**
 * Competitions whose two-legged ties get a qualification probability on the match page (model:qualification). The
 * domestic cups have rules (competition_rules, migration 0067) so the Hybrid AI knows the legs, the venue and how a tie
 * ends, but a probability for them is not shown (ADR 0027): UEFA club cups only.
 */
export const QUALIFICATION_LEAGUES: readonly number[] = [2, 3, 848];

/**
 * Competitions between national teams. Their teams play most matches elsewhere (qualifiers,
 * friendlies, tournaments we do not track), so `sync:support` fetches each team's recent results
 * before a match; without them the form in previews is from the last window of this competition.
 */
export const NATIONAL_TEAM_COMPETITIONS: readonly number[] = [5, 536, 36, 7];

/**
 * What kind of competition a league id is: a national-team competition, a cup between clubs of many countries
 * (API-Football type Cup, country World), a cup inside one country, or a league. From `leagues.type` / `leagues.country`.
 */
export type CompetitionKind = 'LEAGUE' | 'DOMESTIC_CUP' | 'CONTINENTAL_CUP' | 'NATIONAL_TEAM';
export function competitionKind(leagueId: number, type: string | null | undefined, country: string | null | undefined): CompetitionKind {
  if (NATIONAL_TEAM_COMPETITIONS.includes(leagueId)) return 'NATIONAL_TEAM';
  if (type === 'Cup') return country === 'World' ? 'CONTINENTAL_CUP' : 'DOMESTIC_CUP';
  return 'LEAGUE';
}

/** Fixture status codes from API-Football */
export const FIXTURE_STATUS = {
  NOT_STARTED: ['TBD', 'NS'],
  LIVE: ['1H', 'HT', '2H', 'ET', 'BT', 'P', 'SUSP', 'INT', 'LIVE'],
  FINISHED: ['FT', 'AET', 'PEN'],
  CANCELLED_OR_POSTPONED: ['PST', 'CANC', 'ABD', 'AWD', 'WO'],
} as const;

export const FINISHED_STATUSES: readonly string[] = FIXTURE_STATUS.FINISHED;
export const NOT_STARTED_STATUSES: readonly string[] = FIXTURE_STATUS.NOT_STARTED;
export const LIVE_STATUSES: readonly string[] = FIXTURE_STATUS.LIVE;
