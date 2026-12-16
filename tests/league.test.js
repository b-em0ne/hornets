import { CONFIG } from '../src/config.js';
import { getBarrierLayouts } from '../src/barriers.js';
import {
  LEAGUE_STAGES,
  LEAGUE_VERSION,
  PLAYER_TEAM_ID,
  assignMatchMap,
  advanceLeagueRound,
  cloneLeague,
  computeTable,
  createLeague,
  createLeagueStore,
  generateFixtures,
  getLeagueMatch,
  getNextPlayerMatch,
  getPlayerFixture,
  isPlayerOutOfTitleRace,
  normalizeLeagueMaps,
  normalizeLeagueTeams,
  parseLeagueSave,
  recordKnockoutResult,
  recordPlayerResult,
  serializeLeague,
  simulateRest,
  simulateRoundRest,
  simulateScore,
} from '../src/league.js';
import { mulberry32 } from '../src/rng.js';
import { test, assert, assertEqual } from './harness.js';

const L = CONFIG.league;
const HEADS = Array.from({ length: 8 }, (_, index) => ({ id: `head-${index}` }));
const TEAM_IDS = Array.from({ length: L.teamCount }, (_, index) =>
  index === 0 ? PLAYER_TEAM_ID : `bot-${index}`,
);
const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node);

async function readJson(relativePath) {
  const url = new URL(relativePath, import.meta.url);
  if (isNode) {
    const fs = await import('node:fs');
    return JSON.parse(fs.readFileSync(url, 'utf8'));
  }
  const response = await fetch(url);
  assert(response.ok, `${relativePath} failed to load (${response.status})`);
  return response.json();
}

function playPlayerRound(league, playerGoals = 2, opponentGoals = 1) {
  const fixture = getPlayerFixture(league, league.round);
  assert(fixture, `player fixture missing in round ${league.round}`);
  let next = recordPlayerResult(league, fixture.id, playerGoals, opponentGoals);
  next = simulateRoundRest(next, next.round);
  next = advanceLeagueRound(next);
  return next;
}

test('league data files provide 8 teams, a balanced tier mix and 3 maps', async () => {
  const rawTeams = await readJson('../assets/league/teams.json');
  const teams = normalizeLeagueTeams(rawTeams);
  assert(teams.player.name, 'player team name missing');
  assertEqual(teams.bots.length, L.botTeamCount);
  const names = teams.bots.map((team) => team.name);
  assertEqual(new Set(names).size, L.botTeamCount, 'bot names should be unique');
  const counts = { medium: 0, hard: 0, expert: 0 };
  for (const team of teams.bots) {
    assert(team.tier in counts, `unexpected tier ${team.tier}`);
    counts[team.tier] += 1;
  }
  assertEqual(counts, { medium: 2, hard: 3, expert: 2 });
  assertEqual(
    names.slice().sort(),
    ['Dragons', 'Falcons', 'Panthers', 'Sharks', 'Tigers', 'Vipers', 'Wolves'],
    'league bot team names should be English',
  );
  assertEqual(L.teamCount, 1 + L.botTeamCount);
  assertEqual(L.leagueMatchSeconds, CONFIG.match.durationSeconds);
  assertEqual(L.points, { win: 3, draw: 1, loss: 0 });
  assertEqual(L.rounds, L.matchesPerTeam);

  const rawMaps = await readJson('../assets/maps/maps.json');
  const maps = normalizeLeagueMaps(rawMaps);
  assertEqual(maps.length, 3);
  assertEqual(maps.map((map) => map.id).length, new Set(maps.map((map) => map.id)).size);
  assertEqual(
    maps.map((map) => map.barrierLayout),
    ['none', 'barrier1', 'barrier2'],
  );
  const layoutIds = new Set(getBarrierLayouts().map((layout) => layout.id));
  for (const map of maps) {
    assert(map.name, 'map name missing');
    assert(map.background === null || typeof map.background === 'string');
    assert(layoutIds.has(map.barrierLayout), `unknown barrier layout ${map.barrierLayout}`);
  }
  const expanded = normalizeLeagueMaps([
    ...rawMaps,
    { id: 'future', name: 'Future Map', barrierLayout: 'barrier3' },
  ]);
  assertEqual(expanded.length, 4);
  assertEqual(expanded[3].background, null);
});

test('fixtures give every team 4 distinct opponents and balanced home/away', () => {
  for (let seed = 1; seed <= 30; seed += 1) {
    const fixtures = generateFixtures(TEAM_IDS, mulberry32(seed));
    assertEqual(fixtures.length, L.teamCount * L.matchesPerTeam / 2);
    assertEqual(fixtures.length, L.rounds * (L.teamCount / 2));
    const pairs = new Set();
    const opponents = Object.fromEntries(TEAM_IDS.map((id) => [id, new Set()]));
    const home = Object.fromEntries(TEAM_IDS.map((id) => [id, 0]));
    const away = Object.fromEntries(TEAM_IDS.map((id) => [id, 0]));
    const perRound = Object.fromEntries(TEAM_IDS.map((id) => [id, 0]));
    for (let round = 1; round <= L.rounds; round += 1) {
      const inRound = fixtures.filter((fixture) => fixture.round === round);
      assertEqual(inRound.length, L.teamCount / 2, `round ${round} match count`);
      const seen = new Set();
      for (const fixture of inRound) {
        assert(!seen.has(fixture.homeId), `team repeated in round ${round}`);
        assert(!seen.has(fixture.awayId), `team repeated in round ${round}`);
        seen.add(fixture.homeId);
        seen.add(fixture.awayId);
        perRound[fixture.homeId] += 1;
        perRound[fixture.awayId] += 1;
        home[fixture.homeId] += 1;
        away[fixture.awayId] += 1;
        opponents[fixture.homeId].add(fixture.awayId);
        opponents[fixture.awayId].add(fixture.homeId);
        const pair = [fixture.homeId, fixture.awayId].sort().join('|');
        assert(!pairs.has(pair), `duplicate pairing ${pair}`);
        pairs.add(pair);
      }
    }
    for (const id of TEAM_IDS) {
      assertEqual(perRound[id], L.matchesPerTeam, `${id} matches`);
      assertEqual(opponents[id].size, L.matchesPerTeam, `${id} distinct opponents`);
      assertEqual(home[id], L.matchesPerTeam / 2, `${id} home balance`);
      assertEqual(away[id], L.matchesPerTeam / 2, `${id} away balance`);
    }
    const again = generateFixtures(TEAM_IDS, mulberry32(seed));
    assertEqual(fixtures, again, 'fixtures should be deterministic for a seed');
  }
  assert(
    JSON.stringify(generateFixtures(TEAM_IDS, mulberry32(1))) !==
      JSON.stringify(generateFixtures(TEAM_IDS, mulberry32(2))),
    'different seeds should vary fixtures',
  );
});

test('table uses 3/1/0 points and sorts by points, goal difference, goals, tiebreak', () => {
  const teams = Array.from({ length: 8 }, (_, index) => ({
    id: `t${index + 1}`,
    tiebreak: { t1: 0.9, t2: 0.2, t3: 0.5, t4: 0.4, t5: 0.3, t6: 0.1, t7: 0.6, t8: 0.8 }[
      `t${index + 1}`
    ],
  }));
  const played = (id, homeId, awayId, homeGoals, awayGoals) => ({
    id,
    homeId,
    awayId,
    played: true,
    homeGoals,
    awayGoals,
  });
  const league = {
    teams,
    fixtures: [
      played('f1', 't1', 't2', 1, 0),
      played('f2', 't3', 't4', 3, 1),
      played('f3', 't5', 't6', 2, 0),
      played('f4', 't7', 't8', 1, 0),
      played('f5', 't1', 't3', 2, 2),
      played('f6', 't5', 't7', 0, 0),
    ],
  };
  const table = computeTable(league);
  assertEqual(table.map((row) => row.teamId), ['t3', 't5', 't1', 't7', 't8', 't2', 't4', 't6']);
  const byId = Object.fromEntries(table.map((row) => [row.teamId, row]));
  assertEqual(byId.t3.points, 4);
  assertEqual(byId.t3.goalDifference, 2);
  assertEqual(byId.t1.goalsFor, 3);
  assertEqual(byId.t7.goalsFor, 1);
  assertEqual(byId.t8.goalDifference, -1);
  assertEqual(byId.t4.goalsFor, 1);
  assertEqual(byId.t6.goalsFor, 0);

  const swapped = cloneLeague(league);
  swapped.teams.find((team) => team.id === 't2').tiebreak = 0.95;
  const reordered = computeTable(swapped);
  assert(reordered.findIndex((row) => row.teamId === 't2') <
    reordered.findIndex((row) => row.teamId === 't8'), 'seeded tiebreak should reorder equal teams');
});

test('player results are stored as home and away regardless of side', () => {
  let sawHome = false;
  let sawAway = false;
  for (let seed = 1; seed <= 40; seed += 1) {
    let league = createLeague({
      seed,
      playerHeadId: 'head-2',
      heads: HEADS,
      log: () => {},
    });
    const fixture = getPlayerFixture(league, 1);
    const playerHome = fixture.homeId === PLAYER_TEAM_ID;
    league = recordPlayerResult(league, fixture.id, 4, 2);
    const played = league.fixtures.find((item) => item.id === fixture.id);
    assertEqual(played.homeGoals, playerHome ? 4 : 2, `seed ${seed} home goals`);
    assertEqual(played.awayGoals, playerHome ? 2 : 4, `seed ${seed} away goals`);
    const row = league.table.find((item) => item.teamId === PLAYER_TEAM_ID);
    assertEqual(row.points, 3, `seed ${seed} player points`);
    assertEqual(row.goalsFor, 4, `seed ${seed} player goals`);
    assertEqual(row.goalsAgainst, 2, `seed ${seed} player conceded`);
    if (playerHome) sawHome = true;
    else sawAway = true;
  }
  assert(sawHome && sawAway, 'test seeds should cover home and away player matches');
});

test('top 4 build the semi-finals, final and third-place match, with penalty shootouts', () => {
  let league = createLeague({
    seed: 41,
    playerHeadId: 'head-3',
    heads: HEADS,
    log: () => {},
  });
  for (let round = 1; round <= L.rounds; round += 1) {
    league = playPlayerRound(league, 3, 0);
  }
  assertEqual(league.stage, LEAGUE_STAGES.SEMI);
  const top4 = league.table.slice(0, 4).map((row) => row.teamId);
  assertEqual(
    league.bracket.semiFinals.map((match) => [match.homeId, match.awayId]),
    [
      [top4[0], top4[3]],
      [top4[1], top4[2]],
    ],
  );
  assert(getNextPlayerMatch(league), 'player should have a knockout match');

  league = recordKnockoutResult(league, 'sf1', 1, 1);
  const sf1 = league.bracket.semiFinals[0];
  const sf2 = league.bracket.semiFinals[1];
  assert(sf1.penalties, 'drawn semi should go to penalties');
  assert(sf1.winnerId, 'penalty shootout should produce a winner');
  assert(sf2.played && sf2.winnerId, 'other semi should be simulated');
  assertEqual(league.stage, LEAGUE_STAGES.FINALS);
  assert(league.bracket.final && league.bracket.thirdPlace, 'final and third-place missing');
  assertEqual(
    [league.bracket.final.homeId, league.bracket.final.awayId],
    [sf1.winnerId, sf2.winnerId],
  );
  assert(
    league.bracket.thirdPlace.homeId !== sf1.winnerId &&
      league.bracket.thirdPlace.awayId !== sf2.winnerId,
    'semi losers should meet in third-place match',
  );

  league = recordKnockoutResult(league, 'final', 2, 2);
  const final = league.bracket.final;
  const third = league.bracket.thirdPlace;
  assert(final.penalties, 'drawn final should go to penalties');
  assert(final.homeGoals === 2 && final.awayGoals === 2);
  assert(third.played && third.winnerId, 'third-place match should be resolved');
  assertEqual(league.stage, LEAGUE_STAGES.PODIUM);
  assertEqual(league.podium.first, final.winnerId);
  assertEqual(league.podium.second, final.homeId === final.winnerId ? final.awayId : final.homeId);
  assertEqual(league.podium.third, third.winnerId);
  assertEqual(
    new Set([league.podium.first, league.podium.second, league.podium.third, league.podium.fourth]).size,
    4,
  );
  assert(isPlayerOutOfTitleRace(league), 'finished league should be out of title race');
});

test('knockout player matches get random maps and an elimination path to the podium', () => {
  let league = createLeague({
    seed: 515,
    playerHeadId: 'head-4',
    heads: HEADS,
    log: () => {},
  });
  for (let round = 1; round <= L.rounds; round += 1) {
    league = playPlayerRound(league, 3, 0);
  }
  assertEqual(league.stage, LEAGUE_STAGES.SEMI);
  assertEqual(isPlayerOutOfTitleRace(league), false, 'player qualified for the semis');
  const semi = getNextPlayerMatch(league);
  assert(semi && semi.kind === 'semi', 'player semi-final missing');
  assertEqual(getLeagueMatch(league, semi.match.id)?.id, semi.match.id);

  const maps = normalizeLeagueMaps(null);
  const first = assignMatchMap(league, semi.match.id, maps);
  league = first.league;
  assertEqual(getLeagueMatch(league, semi.match.id).mapId, first.map.id);
  assertEqual(league.lastMapId, first.map.id);

  // Lose the semi-final: the player drops into the third-place match and is
  // out of the title race, but can still play for third or skip to the podium.
  const playerIsHome = semi.match.homeId === PLAYER_TEAM_ID;
  league = recordKnockoutResult(
    league,
    semi.match.id,
    playerIsHome ? 0 : 2,
    playerIsHome ? 2 : 0,
  );
  assertEqual(league.stage, LEAGUE_STAGES.FINALS);
  assertEqual(isPlayerOutOfTitleRace(league), true, 'semi loss ends the title race');
  const third = getNextPlayerMatch(league);
  assert(third && third.kind === 'third', 'third-place match missing');
  const second = assignMatchMap(league, third.match.id, maps);
  assert(second.map.id !== first.map.id, 'no immediate map repeat');
  league = second.league;
  assertEqual(getLeagueMatch(league, third.match.id).mapId, second.map.id);

  const finished = simulateRest(league);
  assertEqual(finished.stage, LEAGUE_STAGES.PODIUM);
  assertEqual(finished.fixtures.filter((fixture) => fixture.played).length, 16);
});

test('many seeds give 8 unique heads and never give the player head to a bot', () => {
  for (let seed = 1; seed <= 120; seed += 1) {
    const chosen = HEADS[seed % HEADS.length];
    const warnings = [];
    const league = createLeague({
      seed,
      playerHeadId: chosen.id,
      heads: HEADS,
      log: (message) => warnings.push(message),
    });
    assertEqual(warnings, [], 'full head list should not warn');
    assertEqual(league.teams.length, L.teamCount);
    const headIds = league.teams.map((team) => team.headId);
    assertEqual(new Set(headIds).size, L.teamCount, `heads unique for seed ${seed}`);
    const player = league.teams.find((team) => team.isPlayer);
    assertEqual(player.headId, chosen.id);
    for (const bot of league.teams.filter((team) => !team.isPlayer)) {
      assert(bot.headId !== chosen.id, `bot reused player head for seed ${seed}`);
      assertEqual(bot.tint, null, 'unique heads should not be tinted');
    }
    const tierCounts = { medium: 0, hard: 0, expert: 0 };
    for (const bot of league.teams.filter((team) => !team.isPlayer)) {
      assertEqual(bot.difficulty, bot.tier);
      assertEqual(bot.strength, L.tierStrength[bot.tier]);
      tierCounts[bot.tier] += 1;
    }
    assertEqual(tierCounts, { medium: 2, hard: 3, expert: 2 });
  }
  const a = createLeague({ seed: 777, playerHeadId: 'head-0', heads: HEADS, log: () => {} });
  const b = createLeague({ seed: 777, playerHeadId: 'head-0', heads: HEADS, log: () => {} });
  assertEqual(a.teams, b.teams, 'team head/name/tier assignment deterministic');
  const c = createLeague({ seed: 778, playerHeadId: 'head-0', heads: HEADS, log: () => {} });
  assert(
    JSON.stringify(a.teams.map((team) => [team.headId, team.name])) !==
      JSON.stringify(c.teams.map((team) => [team.headId, team.name])),
    'different seeds should reshuffle head/team assignment',
  );
});

test('short head lists fall back to tinted reused heads with a warning', () => {
  const shortHeads = HEADS.slice(0, 4);
  const warnings = [];
  const league = createLeague({
    seed: 9,
    playerHeadId: 'head-0',
    heads: shortHeads,
    log: (message) => warnings.push(message),
  });
  assertEqual(warnings.length, 1);
  assert(/fallback/i.test(warnings[0]));
  const bots = league.teams.filter((team) => !team.isPlayer);
  assertEqual(bots.filter((bot) => bot.tint === null).length, 3);
  assertEqual(
    new Set(bots.filter((bot) => bot.tint === null).map((bot) => bot.headId)).size,
    3,
  );
  for (const bot of bots.filter((item) => item.tint !== null)) {
    assert(typeof bot.tint === 'string' && bot.tint.startsWith('#'));
    assert(bot.headId !== 'head-0', 'non-player fallback heads should be preferred');
  }
  assert(
    new Set(bots.filter((bot) => bot.tint !== null).map((bot) => bot.tint)).size >= 2,
    'reused heads should get different tints',
  );

  const tinyWarnings = [];
  const tiny = createLeague({
    seed: 10,
    playerHeadId: 'head-0',
    heads: [HEADS[0]],
    log: (message) => tinyWarnings.push(message),
  });
  assertEqual(tinyWarnings.length, 1);
  for (const bot of tiny.teams.filter((team) => !team.isPlayer)) {
    assertEqual(bot.headId, 'head-0');
    assert(typeof bot.tint === 'string');
  }
});

test('simulated scores are realistic 0-4 and favour the stronger team', () => {
  let strongGoals = 0;
  let weakGoals = 0;
  for (let seed = 1; seed <= 1000; seed += 1) {
    const random = mulberry32(seed);
    const score = simulateScore(
      L.tierStrength.expert,
      L.tierStrength.medium,
      random,
    );
    for (const value of [score.homeGoals, score.awayGoals]) {
      assert(Number.isInteger(value) && value >= 0 && value <= L.simulation.maxGoals);
    }
    strongGoals += score.homeGoals;
    weakGoals += score.awayGoals;
    const reverse = simulateScore(
      L.tierStrength.medium,
      L.tierStrength.expert,
      mulberry32(seed + 10000),
    );
    for (const value of [reverse.homeGoals, reverse.awayGoals]) {
      assert(Number.isInteger(value) && value >= 0 && value <= L.simulation.maxGoals);
    }
  }
  assert(strongGoals > weakGoals * 1.5, 'stronger team should score clearly more');
  const avg = (strongGoals + weakGoals) / 2000;
  assert(avg > 0.8 && avg < 2.2, `average goals per team unrealistic: ${avg}`);
});

test('a full simulated league always ends with a valid podium', () => {
  const maps = normalizeLeagueMaps(null);
  for (let seed = 1; seed <= 60; seed += 1) {
    const start = createLeague({
      seed,
      playerHeadId: HEADS[seed % HEADS.length].id,
      heads: HEADS,
      log: () => {},
    });
    const done = simulateRest(start);
    assertEqual(done.stage, LEAGUE_STAGES.PODIUM, `seed ${seed} did not finish`);
    assert(done.podium, `seed ${seed} missing podium`);
    const podiumIds = Object.values(done.podium);
    const validIds = new Set(done.teams.map((team) => team.id));
    assertEqual(new Set(podiumIds).size, 4, 'podium places must be distinct');
    for (const id of podiumIds) assert(validIds.has(id), `invalid podium team ${id}`);
    assertEqual(done.fixtures.filter((fixture) => fixture.played).length, 16);
    for (const fixture of done.fixtures) {
      assert(fixture.played, 'unplayed league fixture');
      assert(fixture.homeGoals >= 0 && fixture.homeGoals <= L.simulation.maxGoals);
      assert(fixture.awayGoals >= 0 && fixture.awayGoals <= L.simulation.maxGoals);
    }
    for (const row of done.table) assertEqual(row.played, L.matchesPerTeam);
    assertEqual(done.table, computeTable(done), 'table should stay sorted after simulation');
    const { semiFinals, thirdPlace, final } = done.bracket;
    assertEqual(semiFinals.length, 2);
    assert(final?.played && thirdPlace?.played, 'knockout not finished');
    for (const match of [...semiFinals, final, thirdPlace]) {
      assert(match.winnerId === match.homeId || match.winnerId === match.awayId);
      if (match.homeGoals === match.awayGoals) {
        assert(match.penalties, 'drawn knockout match needs penalties');
        assert(match.winnerId === match.homeId || match.winnerId === match.awayId);
      } else {
        const expected =
          match.homeGoals > match.awayGoals ? match.homeId : match.awayId;
        assertEqual(match.winnerId, expected);
      }
    }
    assertEqual(done.podium.first, final.winnerId);
    assertEqual(done.podium.third, thirdPlace.winnerId);
    assertEqual(maps.length, 3);
  }
});

test('league maps are picked randomly each match with no immediate repeat', () => {
  const rawMaps = normalizeLeagueMaps(null);
  const extra = normalizeLeagueMaps([
    ...rawMaps,
    { id: 'sky', name: 'Sky Bridge', background: './assets/background.png', barrierLayout: 'barrier3' },
  ]);
  const base = createLeague({
    seed: 2024,
    playerHeadId: 'head-1',
    heads: HEADS,
    log: () => {},
  });
  function pickAll(league, maps, random) {
    let current = league;
    const picks = [];
    for (let round = 1; round <= L.rounds; round += 1) {
      const fixture = getPlayerFixture(current, round);
      const picked = assignMatchMap(current, fixture.id, maps, random);
      current = picked.league;
      picks.push(picked.map.id);
      assertEqual(
        current.fixtures.find((item) => item.id === fixture.id).mapId,
        picked.map.id,
      );
      assertEqual(current.lastMapId, picked.map.id);
    }
    return picks;
  }
  const outcomes = new Set();
  for (let seed = 1; seed <= 40; seed += 1) {
    const picks = pickAll(base, extra, mulberry32(seed));
    for (let i = 1; i < picks.length; i += 1) {
      assert(picks[i] !== picks[i - 1], 'immediate map repeat');
    }
    outcomes.add(picks.join(','));
  }
  assert(outcomes.size > 1, 'map picks should vary from match to match');
  let newMapSeen = false;
  for (let seed = 1; seed <= 120 && !newMapSeen; seed += 1) {
    newMapSeen = pickAll(base, extra, mulberry32(seed)).includes('sky');
  }
  assert(newMapSeen, 'new JSON map should be selectable');

  const fixture = getPlayerFixture(base, 1);
  const picked = assignMatchMap(base, fixture.id, extra, mulberry32(7));
  const loaded = parseLeagueSave(serializeLeague(picked.league));
  assertEqual(loaded, picked.league);
  assertEqual(loaded.lastMapId, picked.map.id);
});

test('saved league loads, resumes identically and falls back when storage is blocked', () => {
  const data = new Map();
  const storage = {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
  const store = createLeagueStore({ storage, log: () => {} });
  const maps = normalizeLeagueMaps(null);
  let league = createLeague({
    seed: 321,
    playerHeadId: 'head-2',
    heads: HEADS,
    log: () => {},
  });
  const firstFixture = getPlayerFixture(league, 1);
  league = assignMatchMap(league, firstFixture.id, maps).league;
  league = playPlayerRound(league, 2, 1);
  assertEqual(league.round, 2);
  assert(store.save(league), 'save should succeed');
  assert(data.get('hornets.league'), 'save should write localStorage');

  const store2 = createLeagueStore({ storage, log: () => {} });
  const loaded = store2.load();
  assertEqual(loaded, league, 'saved league should round-trip exactly');
  assertEqual(
    loaded.teams.map((team) => team.headId),
    league.teams.map((team) => team.headId),
    'resumed league should keep the same heads',
  );
  assertEqual(
    loaded.teams.map((team) => [team.name, team.tier, team.tint]),
    league.teams.map((team) => [team.name, team.tier, team.tint]),
  );

  const continuedOriginal = simulateRest(league);
  const continuedLoaded = simulateRest(loaded);
  assertEqual(continuedLoaded, continuedOriginal, 'resumed simulation should match');
  assertEqual(continuedLoaded.stage, LEAGUE_STAGES.PODIUM);
  assertEqual(
    continuedLoaded.podium,
    continuedOriginal.podium,
  );

  const oldVersion = JSON.stringify({ version: LEAGUE_VERSION - 1, league });
  assertEqual(parseLeagueSave(oldVersion), null);
  assertEqual(parseLeagueSave('{broken'), null);
  assertEqual(parseLeagueSave(serializeLeague(league)), league);
  const legacyNamed = cloneLeague(league);
  legacyNamed.teams = legacyNamed.teams.map((team) =>
    team.isPlayer ? team : { ...team, name: 'Şahinler' },
  );
  const migrated = parseLeagueSave(serializeLeague(legacyNamed));
  assertEqual(
    migrated.teams.filter((team) => !team.isPlayer)[0].name,
    'Falcons',
    'old Turkish bot names should be restored to English on load',
  );
  const oldData = new Map([['hornets.league', oldVersion]]);
  const oldStore = createLeagueStore({
    storage: {
      getItem: (key) => oldData.get(key) ?? null,
      setItem: (key, value) => oldData.set(key, value),
      removeItem: (key) => oldData.delete(key),
    },
    log: () => {},
  });
  assertEqual(oldStore.load(), null, 'old versions must be ignored safely');

  const blockedWarnings = [];
  const blockedStore = createLeagueStore({
    storage: {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    },
    log: (message) => blockedWarnings.push(message),
  });
  assertEqual(blockedStore.save(league), false, 'blocked save should report failure');
  assertEqual(blockedStore.load(), league, 'blocked storage should use memory fallback');
  assertEqual(blockedWarnings.length, 1, 'blocked storage warning should not spam');
  blockedStore.clear();
  assertEqual(blockedStore.load(), null);
});
