// Single-player Champions League style mode. Pure, serialisable league
// engine: 8 teams, 4 league rounds, top-4 knockout and a 1st/2nd/3rd podium.
// Nothing here touches match physics; played matches feed results in through
// recordFixtureResult / recordKnockoutResult.
import { CONFIG } from './config.js';
import { DEFAULT_BARRIER_LAYOUT } from './barriers.js';
import { DEFAULT_HEAD_ID } from './heads.js';
import { mulberry32, nextRandom, shuffleCopy } from './rng.js';

const L = CONFIG.league;

export const LEAGUE_VERSION = 1;
export const LEAGUE_STORAGE_KEY = 'hornets.league';
export const PLAYER_TEAM_ID = 'player';
export const LEAGUE_STAGES = Object.freeze({
  LEAGUE: 'league',
  SEMI: 'semi',
  FINALS: 'finals',
  PODIUM: 'podium',
});
export const TIERS = Object.freeze(['medium', 'hard', 'expert']);

export const FALLBACK_TEAMS = Object.freeze({
  player: { name: 'Hornets' },
  bots: [
    { name: 'Falcons', tier: 'medium' },
    { name: 'Tigers', tier: 'medium' },
    { name: 'Sharks', tier: 'hard' },
    { name: 'Wolves', tier: 'hard' },
    { name: 'Dragons', tier: 'hard' },
    { name: 'Panthers', tier: 'expert' },
    { name: 'Vipers', tier: 'expert' },
  ],
});

// Older saves written during the Turkish translation stored Turkish bot names.
// Rename them on load so an in-progress season keeps its teams with English names.
const LEGACY_TEAM_NAMES = Object.freeze({
  Şahinler: 'Falcons',
  Kaplanlar: 'Tigers',
  Köpekbalıkları: 'Sharks',
  Kurtlar: 'Wolves',
  Ejderhalar: 'Dragons',
  Panterler: 'Panthers',
  Engerekler: 'Vipers',
});

export const FALLBACK_MAPS = Object.freeze([
  {
    id: 'classic',
    name: 'Klasik Arena',
    background: null,
    barrierLayout: 'none',
  },
  {
    id: 'center-platform',
    name: 'Orta Platform',
    background: null,
    barrierLayout: 'barrier1',
  },
  {
    id: 'twin-platforms',
    name: 'İkiz Platformlar',
    background: null,
    barrierLayout: 'barrier2',
  },
]);

function normalizeTier(value) {
  const tier = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return TIERS.includes(tier) ? tier : 'medium';
}

export function normalizeLeagueTeams(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const playerName =
    typeof source.player?.name === 'string' && source.player.name.trim()
      ? source.player.name.trim()
      : FALLBACK_TEAMS.player.name;
  const rawBots = Array.isArray(source.bots) ? source.bots : [];
  const bots = [];
  for (let i = 0; i < L.botTeamCount; i += 1) {
    const row = rawBots[i] || FALLBACK_TEAMS.bots[i % FALLBACK_TEAMS.bots.length];
    bots.push({
      name:
        typeof row?.name === 'string' && row.name.trim()
          ? row.name.trim()
          : `Bot ${i + 1}`,
      tier: normalizeTier(row?.tier),
    });
  }
  return { player: { name: playerName }, bots };
}

export function normalizeLeagueMaps(raw) {
  const rows = Array.isArray(raw) ? raw : Array.isArray(raw?.maps) ? raw.maps : [];
  const maps = [];
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !row.id.trim()) continue;
    maps.push({
      id: row.id.trim(),
      name: typeof row.name === 'string' && row.name.trim() ? row.name.trim() : row.id.trim(),
      background:
        typeof row.background === 'string' && row.background.trim()
          ? row.background.trim()
          : null,
      barrierLayout:
        typeof row.barrierLayout === 'string' && row.barrierLayout.trim()
          ? row.barrierLayout.trim()
          : DEFAULT_BARRIER_LAYOUT,
    });
  }
  if (!maps.length) return FALLBACK_MAPS.map((map) => ({ ...map }));
  return maps;
}

async function loadJson(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function loadLeagueTeams(url = './assets/league/teams.json') {
  try {
    return normalizeLeagueTeams(await loadJson(url));
  } catch (error) {
    console.warn('[hornets] league teams failed to load, using fallback teams', error);
    return normalizeLeagueTeams(FALLBACK_TEAMS);
  }
}

export async function loadLeagueMaps(url = './assets/maps/maps.json') {
  try {
    return normalizeLeagueMaps(await loadJson(url));
  } catch (error) {
    console.warn('[hornets] league maps failed to load, using fallback maps', error);
    return normalizeLeagueMaps(FALLBACK_MAPS);
  }
}

export function cloneLeague(league) {
  return JSON.parse(JSON.stringify(league));
}

function takeRandom(holder) {
  const roll = nextRandom(holder.rng);
  holder.rng = roll.state;
  return roll.value;
}

function circleRounds(orderedIds, roundCount) {
  const n = orderedIds.length;
  const fixed = orderedIds[0];
  const rotating = orderedIds.slice(1);
  const rounds = [];
  for (let r = 0; r < roundCount; r += 1) {
    const circle = [fixed, ...rotating];
    const pairs = [];
    for (let i = 0; i < n / 2; i += 1) {
      pairs.push({ a: circle[i], b: circle[n - 1 - i] });
    }
    rounds.push(pairs);
    rotating.unshift(rotating.pop());
  }
  return rounds;
}

function orientRounds(rounds, teamIds, random) {
  const edges = [];
  for (let r = 0; r < rounds.length; r += 1) {
    for (let m = 0; m < rounds[r].length; m += 1) {
      edges.push({ r, m, a: rounds[r][m].a, b: rounds[r][m].b });
    }
  }
  const order = shuffleCopy(edges.map((_, index) => index), random);
  const firstHome = edges.map(() => random() < 0.5);
  const minHome = Math.floor(rounds.length / 2);
  const maxHome = Math.ceil(rounds.length / 2);
  const homeCount = Object.fromEntries(teamIds.map((id) => [id, 0]));
  const remaining = Object.fromEntries(teamIds.map((id) => [id, rounds.length]));
  const result = rounds.map((pairs) => pairs.map(() => null));

  function dfs(position) {
    if (position === order.length) {
      return teamIds.every(
        (id) => homeCount[id] >= minHome && homeCount[id] <= maxHome,
      );
    }
    const edge = edges[order[position]];
    const { r, m, a, b } = edge;
    remaining[a] -= 1;
    remaining[b] -= 1;
    const options =
      firstHome[order[position]]
        ? [
            { homeId: a, awayId: b },
            { homeId: b, awayId: a },
          ]
        : [
            { homeId: b, awayId: a },
            { homeId: a, awayId: b },
          ];
    for (const option of options) {
      homeCount[option.homeId] += 1;
      const valid =
        homeCount[option.homeId] <= maxHome &&
        homeCount[a] + remaining[a] >= minHome &&
        homeCount[b] + remaining[b] >= minHome;
      if (valid) {
        result[r][m] = option;
        if (dfs(position + 1)) return true;
      }
      homeCount[option.homeId] -= 1;
    }
    remaining[a] += 1;
    remaining[b] += 1;
    return false;
  }

  if (!dfs(0)) throw new Error('Could not generate balanced league fixtures');
  return result;
}

export function generateFixtures(teamIds, random = mulberry32(1)) {
  const ordered = shuffleCopy(teamIds, random);
  const rounds = circleRounds(ordered, L.rounds);
  const oriented = orientRounds(rounds, ordered, random);
  const roundOrder = shuffleCopy(
    rounds.map((_, index) => index),
    random,
  );
  const fixtures = [];
  roundOrder.forEach((roundIndex, position) => {
    const matchOrder = shuffleCopy(
      rounds[roundIndex].map((_, index) => index),
      random,
    );
    matchOrder.forEach((matchIndex, matchPosition) => {
      const match = oriented[roundIndex][matchIndex];
      fixtures.push({
        id: `r${position + 1}-m${matchPosition + 1}`,
        round: position + 1,
        homeId: match.homeId,
        awayId: match.awayId,
        played: false,
        homeGoals: null,
        awayGoals: null,
        simulated: false,
        mapId: null,
      });
    });
  });
  return fixtures;
}

function emptyBracket() {
  return { semiFinals: [], thirdPlace: null, final: null };
}

export function createLeague({
  seed = 1,
  playerHeadId = DEFAULT_HEAD_ID,
  heads = [],
  teamsData = FALLBACK_TEAMS,
  log = console.warn,
} = {}) {
  const seed32 = Number(seed) >>> 0;
  const rngHolder = { rng: seed32 };
  const random = () => takeRandom(rngHolder);

  const headIds = [];
  for (const head of Array.isArray(heads) ? heads : []) {
    if (head && typeof head.id === 'string' && head.id && !headIds.includes(head.id)) {
      headIds.push(head.id);
    }
  }
  const wantedHead =
    typeof playerHeadId === 'string' && playerHeadId ? playerHeadId : DEFAULT_HEAD_ID;
  const playerHead = headIds.includes(wantedHead)
    ? wantedHead
    : headIds[0] || wantedHead;
  const unused = shuffleCopy(
    headIds.filter((id) => id !== playerHead),
    random,
  );
  const nonPlayerHeads = headIds.filter((id) => id !== playerHead);
  const fallbackHeadPool = nonPlayerHeads.length
    ? nonPlayerHeads
    : headIds.length
      ? headIds
      : [playerHead];
  const tints =
    Array.isArray(L.headTints) && L.headTints.length ? L.headTints : ['#ff8a5b'];

  const slots = [];
  let warnedShortHeads = false;
  for (let i = 0; i < L.botTeamCount; i += 1) {
    if (i < unused.length) {
      slots.push({ headId: unused[i], tint: null });
      continue;
    }
    if (!warnedShortHeads) {
      warnedShortHeads = true;
      log(
        '[hornets] League heads fallback: fewer than 7 unused heads in heads.json; reusing heads with colour tints.',
      );
    }
    const poolIndex = Math.min(
      fallbackHeadPool.length - 1,
      Math.floor(random() * fallbackHeadPool.length),
    );
    slots.push({
      headId: fallbackHeadPool[poolIndex] || playerHead,
      tint: tints[(i - unused.length) % tints.length],
    });
  }

  const teamsDef = normalizeLeagueTeams(teamsData);
  const shuffledBotDefs = shuffleCopy(teamsDef.bots.slice(0, L.botTeamCount), random);
  const teams = [
    {
      id: PLAYER_TEAM_ID,
      name: teamsDef.player.name,
      isPlayer: true,
      tier: null,
      difficulty: null,
      strength: L.playerStrength,
      headId: playerHead,
      tint: null,
      tiebreak: random(),
    },
    ...shuffledBotDefs.map((definition, index) => ({
      id: `bot-${index + 1}`,
      name: definition.name,
      isPlayer: false,
      tier: definition.tier,
      difficulty: definition.tier,
      strength: L.tierStrength[definition.tier] ?? L.tierStrength.medium,
      headId: slots[index].headId,
      tint: slots[index].tint,
      tiebreak: random(),
    })),
  ];

  const fixtures = generateFixtures(
    teams.map((team) => team.id),
    random,
  );
  const league = {
    version: LEAGUE_VERSION,
    seed: seed32,
    rng: rngHolder.rng,
    playerHeadId: playerHead,
    teams,
    fixtures,
    table: [],
    round: 1,
    stage: LEAGUE_STAGES.LEAGUE,
    bracket: emptyBracket(),
    podium: null,
    lastMapId: null,
    pendingPenaltyMatchId: null,
  };
  league.rng = rngHolder.rng;
  league.table = computeTable(league);
  return league;
}

function compareTiebreak(a, b, tiebreaks) {
  const ta = Number(tiebreaks[a]) || 0;
  const tb = Number(tiebreaks[b]) || 0;
  if (tb !== ta) return tb - ta;
  return a.localeCompare(b);
}

export function computeTable(league) {
  const rows = new Map();
  for (const team of league.teams || []) {
    rows.set(team.id, {
      teamId: team.id,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDifference: 0,
      points: 0,
    });
  }
  for (const fixture of league.fixtures || []) {
    if (!fixture.played) continue;
    const home = rows.get(fixture.homeId);
    const away = rows.get(fixture.awayId);
    if (!home || !away) continue;
    const homeGoals = fixture.homeGoals ?? 0;
    const awayGoals = fixture.awayGoals ?? 0;
    home.played += 1;
    away.played += 1;
    home.goalsFor += homeGoals;
    home.goalsAgainst += awayGoals;
    away.goalsFor += awayGoals;
    away.goalsAgainst += homeGoals;
    if (homeGoals > awayGoals) {
      home.won += 1;
      away.lost += 1;
      home.points += L.points.win;
    } else if (homeGoals < awayGoals) {
      away.won += 1;
      home.lost += 1;
      away.points += L.points.win;
    } else {
      home.drawn += 1;
      away.drawn += 1;
      home.points += L.points.draw;
      away.points += L.points.draw;
    }
  }
  const tiebreaks = Object.fromEntries(
    (league.teams || []).map((team) => [team.id, team.tiebreak]),
  );
  const table = [...rows.values()].map((row) => ({
    ...row,
    goalDifference: row.goalsFor - row.goalsAgainst,
  }));
  table.sort(
    (a, b) =>
      b.points - a.points ||
      b.goalDifference - a.goalDifference ||
      b.goalsFor - a.goalsFor ||
      compareTiebreak(a.teamId, b.teamId, tiebreaks),
  );
  return table;
}

export function getTeam(league, teamId) {
  return (league.teams || []).find((team) => team.id === teamId) || null;
}

export function getPlayerTeam(league) {
  return getTeam(league, PLAYER_TEAM_ID);
}

export function getRoundFixtures(league, round = league.round) {
  return (league.fixtures || []).filter((fixture) => fixture.round === round);
}

export function isRoundComplete(league, round = league.round) {
  const fixtures = getRoundFixtures(league, round);
  return fixtures.length > 0 && fixtures.every((fixture) => fixture.played);
}

export function getPlayerFixture(league, round = league.round) {
  return (
    getRoundFixtures(league, round).find(
      (fixture) =>
        fixture.homeId === PLAYER_TEAM_ID || fixture.awayId === PLAYER_TEAM_ID,
    ) || null
  );
}

function normalizeGoals(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.floor(number);
}

export function recordFixtureResult(
  league,
  fixtureId,
  homeGoals,
  awayGoals,
  { simulated = false } = {},
) {
  const next = cloneLeague(league);
  const fixture = next.fixtures.find((item) => item.id === fixtureId);
  if (!fixture) return next;
  fixture.homeGoals = normalizeGoals(homeGoals);
  fixture.awayGoals = normalizeGoals(awayGoals);
  fixture.played = true;
  fixture.simulated = Boolean(simulated);
  next.table = computeTable(next);
  return next;
}

// The match engine always reports the score as [player, opponent] because the
// player controls the left side, but league results are home/away. This keeps
// the conversion in one tested place for both league and knockout matches.
export function recordPlayerResult(league, matchId, playerGoals, opponentGoals) {
  const match = getLeagueMatch(league, matchId);
  if (!match) return cloneLeague(league);
  const playerIsHome = match.homeId === PLAYER_TEAM_ID;
  const homeGoals = playerIsHome ? playerGoals : opponentGoals;
  const awayGoals = playerIsHome ? opponentGoals : playerGoals;
  const isFixture = (league.fixtures || []).some((fixture) => fixture.id === matchId);
  return isFixture
    ? recordFixtureResult(league, matchId, homeGoals, awayGoals)
    : recordKnockoutResult(league, matchId, homeGoals, awayGoals);
}

function samplePoisson(lambda, random, maxGoals) {
  const limit = Math.exp(-lambda);
  let goals = 0;
  let product = 1;
  do {
    goals += 1;
    product *= random();
  } while (product > limit && goals <= maxGoals);
  return Math.min(maxGoals, goals - 1);
}

export function simulateScore(homeStrength, awayStrength, random = mulberry32(1)) {
  const S = L.simulation;
  const edge = (homeStrength - awayStrength) * S.strengthSlope;
  const clamp = (value) => Math.max(S.minExpectedGoals, Math.min(S.maxExpectedGoals, value));
  const homeLambda = clamp(S.baseExpectedGoals + S.homeAdvantage + edge);
  const awayLambda = clamp(S.baseExpectedGoals - S.homeAdvantage - edge);
  return {
    homeGoals: samplePoisson(homeLambda, random, S.maxGoals),
    awayGoals: samplePoisson(awayLambda, random, S.maxGoals),
  };
}

function simulateFixtureInPlace(league, fixture) {
  const home = getTeam(league, fixture.homeId);
  const away = getTeam(league, fixture.awayId);
  if (!home || !away) return;
  const score = simulateScore(home.strength, away.strength, () => takeRandom(league));
  fixture.homeGoals = score.homeGoals;
  fixture.awayGoals = score.awayGoals;
  fixture.played = true;
  fixture.simulated = true;
}

export function simulateRoundRest(league, round = league.round) {
  const next = cloneLeague(league);
  for (const fixture of next.fixtures) {
    if (fixture.round !== round || fixture.played) continue;
    if (fixture.homeId === PLAYER_TEAM_ID || fixture.awayId === PLAYER_TEAM_ID) continue;
    simulateFixtureInPlace(next, fixture);
  }
  next.table = computeTable(next);
  return next;
}

function makeKnockoutMatch(id, homeId, awayId) {
  return {
    id,
    homeId,
    awayId,
    played: false,
    homeGoals: null,
    awayGoals: null,
    simulated: false,
    penalties: null,
    winnerId: null,
    mapId: null,
  };
}

function startKnockout(league) {
  league.table = computeTable(league);
  const top = league.table
    .slice(0, L.qualifiers)
    .map((row) => row.teamId);
  league.bracket = {
    semiFinals: [
      makeKnockoutMatch('sf1', top[0], top[3]),
      makeKnockoutMatch('sf2', top[1], top[2]),
    ],
    thirdPlace: null,
    final: null,
  };
  league.stage = LEAGUE_STAGES.SEMI;
  league.podium = null;
}

export function beginKnockout(league) {
  const next = cloneLeague(league);
  startKnockout(next);
  return next;
}

export function advanceLeagueRound(league) {
  const next = cloneLeague(league);
  if (next.stage !== LEAGUE_STAGES.LEAGUE) return next;
  if (!isRoundComplete(next, next.round)) return next;
  if (next.round < L.rounds) {
    next.round += 1;
    return next;
  }
  startKnockout(next);
  return next;
}

function kickWinnerLoser(match) {
  const winnerId = match.winnerId;
  const loserId = winnerId === match.homeId ? match.awayId : match.homeId;
  return { winnerId, loserId };
}

function findKnockoutMatch(league, matchId) {
  const bracket = league.bracket;
  if (!bracket) return null;
  if (bracket.final?.id === matchId) return bracket.final;
  if (bracket.thirdPlace?.id === matchId) return bracket.thirdPlace;
  return (bracket.semiFinals || []).find((match) => match.id === matchId) || null;
}

function isSemiMatch(league, matchId) {
  return (league.bracket?.semiFinals || []).some((match) => match.id === matchId);
}

function settleKnockoutOutcome(league, match) {
  if (match.homeGoals === match.awayGoals) {
    const homeWins = takeRandom(league) < 0.5;
    const P = L.penalties;
    match.penalties = {
      home: homeWins ? P.winnerGoals : P.loserGoals,
      away: homeWins ? P.loserGoals : P.winnerGoals,
    };
    match.winnerId = homeWins ? match.homeId : match.awayId;
  } else {
    match.penalties = null;
    match.winnerId = match.homeGoals > match.awayGoals ? match.homeId : match.awayId;
  }
}

function simulateKnockoutMatch(league, match) {
  const home = getTeam(league, match.homeId);
  const away = getTeam(league, match.awayId);
  if (!home || !away) return;
  const score = simulateScore(home.strength, away.strength, () => takeRandom(league));
  match.homeGoals = score.homeGoals;
  match.awayGoals = score.awayGoals;
  match.played = true;
  match.simulated = true;
  settleKnockoutOutcome(league, match);
}

function progressKnockout(league) {
  const bracket = league.bracket;
  if (!bracket) return;
  if (!bracket.final) {
    const semis = bracket.semiFinals || [];
    if (semis.length && semis.every((match) => match.played && match.winnerId)) {
      const first = kickWinnerLoser(semis[0]);
      const second = kickWinnerLoser(semis[1]);
      bracket.final = makeKnockoutMatch('final', first.winnerId, second.winnerId);
      bracket.thirdPlace = makeKnockoutMatch('third', first.loserId, second.loserId);
      league.stage = LEAGUE_STAGES.FINALS;
    }
  }
  const final = bracket.final;
  const third = bracket.thirdPlace;
  if (final?.played && final.winnerId && third?.played && third.winnerId) {
    const finalResult = kickWinnerLoser(final);
    const thirdResult = kickWinnerLoser(third);
    league.podium = {
      first: finalResult.winnerId,
      second: finalResult.loserId,
      third: thirdResult.winnerId,
      fourth: thirdResult.loserId,
    };
    league.stage = LEAGUE_STAGES.PODIUM;
  }
}

export function recordKnockoutResult(
  league,
  matchId,
  homeGoals,
  awayGoals,
  { simulated = false } = {},
) {
  const next = cloneLeague(league);
  const match = findKnockoutMatch(next, matchId);
  if (!match) return next;
  match.homeGoals = normalizeGoals(homeGoals);
  match.awayGoals = normalizeGoals(awayGoals);
  match.played = true;
  match.simulated = Boolean(simulated);
  settleKnockoutOutcome(next, match);

  if (isSemiMatch(next, matchId)) {
    for (const semi of next.bracket.semiFinals) {
      if (!semi.played) simulateKnockoutMatch(next, semi);
    }
  } else {
    if (next.bracket.final && !next.bracket.final.played) {
      simulateKnockoutMatch(next, next.bracket.final);
    }
    if (next.bracket.thirdPlace && !next.bracket.thirdPlace.played) {
      simulateKnockoutMatch(next, next.bracket.thirdPlace);
    }
  }
  progressKnockout(next);
  return next;
}

export function assignMatchMap(league, matchId, maps = FALLBACK_MAPS, random = Math.random) {
  const next = cloneLeague(league);
  const pool = normalizeLeagueMaps(maps);
  const candidates = pool.filter((map) => map.id !== next.lastMapId);
  const choices = candidates.length ? candidates : pool;
  const roll = typeof random === 'function' ? random() : Math.random();
  const map = {
    ...choices[Math.min(choices.length - 1, Math.max(0, Math.floor(roll * choices.length)))],
  };
  next.lastMapId = map.id;
  const match =
    next.fixtures.find((fixture) => fixture.id === matchId) ||
    findKnockoutMatch(next, matchId);
  if (match) match.mapId = map.id;
  return { league: next, map };
}

export function getLeagueMatch(league, matchId) {
  return (
    (league.fixtures || []).find((fixture) => fixture.id === matchId) ||
    findKnockoutMatch(league, matchId)
  );
}

export function getNextPlayerMatch(league) {
  if (league.stage === LEAGUE_STAGES.LEAGUE) {
    const fixture = getPlayerFixture(league, league.round);
    return fixture && !fixture.played
      ? { kind: 'league', round: fixture.round, match: fixture }
      : null;
  }
  if (league.stage === LEAGUE_STAGES.SEMI) {
    const match = (league.bracket?.semiFinals || []).find(
      (item) =>
        !item.played &&
        (item.homeId === PLAYER_TEAM_ID || item.awayId === PLAYER_TEAM_ID),
    );
    return match ? { kind: 'semi', match } : null;
  }
  if (league.stage === LEAGUE_STAGES.FINALS) {
    for (const [kind, match] of [
      ['final', league.bracket?.final],
      ['third', league.bracket?.thirdPlace],
    ]) {
      if (
        match &&
        !match.played &&
        (match.homeId === PLAYER_TEAM_ID || match.awayId === PLAYER_TEAM_ID)
      ) {
        return { kind, match };
      }
    }
  }
  return null;
}

export function isPlayerOutOfTitleRace(league) {
  if (league.stage === LEAGUE_STAGES.PODIUM) return true;
  if (league.stage === LEAGUE_STAGES.SEMI) {
    return !(league.bracket?.semiFinals || []).some(
      (match) => match.homeId === PLAYER_TEAM_ID || match.awayId === PLAYER_TEAM_ID,
    );
  }
  if (league.stage === LEAGUE_STAGES.FINALS) {
    const final = league.bracket?.final;
    return !final || (final.homeId !== PLAYER_TEAM_ID && final.awayId !== PLAYER_TEAM_ID);
  }
  return false;
}

export function simulateRest(league) {
  let next = cloneLeague(league);
  let guard = 0;
  while (next.stage !== LEAGUE_STAGES.PODIUM && guard < 64) {
    guard += 1;
    if (next.stage === LEAGUE_STAGES.LEAGUE) {
      if (!isRoundComplete(next, next.round)) {
        for (const fixture of next.fixtures) {
          if (fixture.round === next.round && !fixture.played) {
            simulateFixtureInPlace(next, fixture);
          }
        }
        next.table = computeTable(next);
      }
      next = advanceLeagueRound(next);
      continue;
    }
    if (next.stage === LEAGUE_STAGES.SEMI) {
      for (const match of next.bracket.semiFinals) {
        if (!match.played) simulateKnockoutMatch(next, match);
      }
      progressKnockout(next);
      continue;
    }
    if (next.stage === LEAGUE_STAGES.FINALS) {
      if (next.bracket.final && !next.bracket.final.played) {
        simulateKnockoutMatch(next, next.bracket.final);
      }
      if (next.bracket.thirdPlace && !next.bracket.thirdPlace.played) {
        simulateKnockoutMatch(next, next.bracket.thirdPlace);
      }
      progressKnockout(next);
      continue;
    }
    break;
  }
  return next;
}

export function serializeLeague(league) {
  return JSON.stringify({ version: LEAGUE_VERSION, league });
}

export function parseLeagueSave(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || data.version !== LEAGUE_VERSION) return null;
    const league = data.league;
    if (!league || league.version !== LEAGUE_VERSION) return null;
    if (league.stage !== LEAGUE_STAGES.LEAGUE && league.stage !== LEAGUE_STAGES.SEMI &&
        league.stage !== LEAGUE_STAGES.FINALS && league.stage !== LEAGUE_STAGES.PODIUM) {
      return null;
    }
    if (!Array.isArray(league.teams) || league.teams.length !== L.teamCount) return null;
    if (!Array.isArray(league.fixtures) || !Array.isArray(league.table)) return null;
    if (!league.bracket || typeof league.bracket !== 'object') return null;
    for (const team of league.teams) {
      if (team && LEGACY_TEAM_NAMES[team.name]) team.name = LEGACY_TEAM_NAMES[team.name];
    }
    return league;
  } catch {
    return null;
  }
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function createLeagueStore({
  storage = defaultStorage(),
  key = LEAGUE_STORAGE_KEY,
  log = console.warn,
} = {}) {
  let memoryRaw = null;
  let warned = false;

  function warn(action) {
    if (warned) return;
    warned = true;
    log(`[hornets] League storage ${action} blocked; using in-memory fallback.`);
  }

  return {
    load() {
      if (memoryRaw) {
        const cached = parseLeagueSave(memoryRaw);
        if (cached) return cached;
      }
      try {
        if (!storage || typeof storage.getItem !== 'function') return null;
        const raw = storage.getItem(key);
        const league = parseLeagueSave(raw);
        if (league) memoryRaw = raw;
        return league;
      } catch {
        warn('read');
        return memoryRaw ? parseLeagueSave(memoryRaw) : null;
      }
    },
    save(league) {
      let raw;
      try {
        raw = serializeLeague(league);
      } catch (error) {
        warn('write');
        return false;
      }
      memoryRaw = raw;
      try {
        if (!storage || typeof storage.setItem !== 'function') {
          throw new Error('storage unavailable');
        }
        storage.setItem(key, raw);
        return true;
      } catch {
        warn('write');
        return false;
      }
    },
    clear() {
      memoryRaw = null;
      try {
        if (storage && typeof storage.removeItem === 'function') {
          storage.removeItem(key);
        }
      } catch {
        warn('write');
      }
    },
  };
}
