// Pure tournament-room state and lobby rules. No DOM, no network, no timers:
// the host owns this plain serialisable object and broadcasts it to clients.
import { CONFIG } from './config.js';
import { DEFAULT_HEAD_ID } from './heads.js';
import { simulateScore } from './league.js';
import { nextRandom } from './rng.js';

const T = CONFIG.tournament;

export const TOURNAMENT_PHASES = Object.freeze({
  LOBBY: 'lobby',
  ROUND: 'round',
  COMPLETE: 'complete',
  CANCELLED: 'cancelled',
});

export const TOURNAMENT_STATE_VERSION = T.stateVersion;

function ok(state) {
  return { ok: true, state };
}

function fail(error) {
  return { ok: false, error };
}

function bump(state, patch) {
  return { ...state, ...patch, revision: (state.revision || 0) + 1 };
}

export function normalizeBotDifficulty(value) {
  return T.botDifficulties.includes(value) ? value : T.defaultBotDifficulty;
}

export function normalizeTournamentMatchSeconds(value) {
  const seconds = Math.round(Number(value));
  return CONFIG.match.durationOptions.includes(seconds) ? seconds : T.tournamentMatchSeconds;
}

// Unknown/absent map ids fall back to the first/default League map entry.
export function resolveTournamentMapEntry(mapId, maps = []) {
  const pool =
    Array.isArray(maps) && maps.length
      ? maps
      : [{ id: 'classic', name: 'Klasik Arena', background: null, barrierLayout: 'none' }];
  return pool.find((map) => map.id === mapId) || pool[0];
}

// Total slots = smallest configured slot size (4 or 8) that fits the humans.
export function slotsForHumans(humanCount) {
  const sizes = [...T.slotSizes].sort((a, b) => a - b);
  const count = Math.max(0, Math.min(T.maxPlayers, Math.floor(Number(humanCount) || 0)));
  return sizes.find((size) => size >= count) || sizes[sizes.length - 1];
}

export function botsForHumans(humanCount) {
  const count = Math.max(0, Math.min(T.maxPlayers, Math.floor(Number(humanCount) || 0)));
  return Math.max(0, slotsForHumans(count) - count);
}

export function humanPlayers(state) {
  return (state?.players || []).filter((player) => !player.isBot);
}

export function botPlayers(state) {
  return (state?.players || []).filter((player) => player.isBot);
}

export function readyHumanCount(state) {
  return humanPlayers(state).filter((player) => player.ready && player.connected !== false).length;
}

export function canStartTournament(state) {
  return state?.phase === TOURNAMENT_PHASES.LOBBY && readyHumanCount(state) >= T.minHumans;
}

export function getTournamentLobbyInfo(state) {
  const humans = humanPlayers(state).length;
  return {
    humans,
    maxPlayers: T.maxPlayers,
    minHumans: T.minHumans,
    readyHumans: readyHumanCount(state),
    slots: slotsForHumans(humans),
    botCount: botsForHumans(humans),
    canStart: canStartTournament(state),
  };
}

export function getTournamentPlayer(state, id) {
  return (state?.players || []).find((player) => player.id === id) || null;
}

export function isTournamentHost(state, id) {
  return Boolean(state && id && state.hostId === id);
}

export function createTournamentRoom({
  code = '',
  hostId,
  hostHead = DEFAULT_HEAD_ID,
  hostName = '',
  dedicatedHost = false,
  botDifficulty = T.defaultBotDifficulty,
  matchSeconds = T.tournamentMatchSeconds,
  seed = 1,
} = {}) {
  const id = String(hostId || 'host');
  const head = hostHead || DEFAULT_HEAD_ID;
  const name =
    typeof hostName === 'string' && hostName.trim() ? hostName.trim() : head;
  const hostOnly = Boolean(dedicatedHost);
  const hostPlayer = {
    id,
    number: 1,
    name,
    head,
    isHost: true,
    isBot: false,
    ready: false,
    connected: true,
    away: false,
  };
  return {
    version: T.stateVersion,
    code: String(code || ''),
    hostId: id,
    phase: TOURNAMENT_PHASES.LOBBY,
    settings: {
      botDifficulty: normalizeBotDifficulty(botDifficulty),
      matchSeconds: normalizeTournamentMatchSeconds(matchSeconds),
      dedicatedHost: hostOnly,
    },
    players: hostOnly ? [] : [hostPlayer],
    seed: (Number(seed) || 1) >>> 0,
    rng: (Number(seed) || 1) >>> 0,
    revision: 0,
    roundIndex: 0,
    slots: null,
    bracket: null,
    matches: [],
    podium: null,
    cancelReason: null,
  };
}

export function joinTournamentRoom(state, { id, head = DEFAULT_HEAD_ID, name = '' } = {}) {
  if (!state) return fail('invalid');
  if (state.phase !== TOURNAMENT_PHASES.LOBBY) return fail('started');
  const playerId = String(id || '');
  if (!playerId) return fail('invalid');
  if (playerId === state.hostId) return fail('duplicate');
  if (state.players.some((player) => player.id === playerId)) return fail('duplicate');
  const humans = humanPlayers(state);
  if (humans.length >= T.maxPlayers) return fail('full');
  const number = humans.reduce((max, player) => Math.max(max, player.number || 0), 0) + 1;
  const headId = head || DEFAULT_HEAD_ID;
  const player = {
    id: playerId,
    number,
    name: typeof name === 'string' && name.trim() ? name.trim() : headId,
    head: headId,
    isHost: false,
    isBot: false,
    ready: false,
    connected: true,
    away: false,
  };
  return ok(bump(state, { players: [...state.players, player] }));
}

export function setTournamentReady(state, id, ready) {
  if (!state || state.phase !== TOURNAMENT_PHASES.LOBBY) return fail('started');
  const player = getTournamentPlayer(state, id);
  if (!player || player.isBot) return fail('not-found');
  const value = Boolean(ready);
  if (player.ready === value && player.connected !== false) return ok(state);
  return ok(
    bump(state, {
      players: state.players.map((row) =>
        row.id === id ? { ...row, ready: value, connected: true } : row,
      ),
    }),
  );
}

export function setTournamentHead(state, id, head, name = '') {
  if (!state || state.phase !== TOURNAMENT_PHASES.LOBBY) return fail('started');
  const player = getTournamentPlayer(state, id);
  if (!player || player.isBot) return fail('not-found');
  if (typeof head !== 'string' || !head) return fail('invalid');
  const playerName =
    typeof name === 'string' && name.trim() ? name.trim() : head;
  if (player.head === head && player.name === playerName) return ok(state);
  return ok(
    bump(state, {
      players: state.players.map((row) =>
        row.id === id ? { ...row, head, name: playerName } : row,
      ),
    }),
  );
}

export function setTournamentBotDifficulty(state, actorId, difficulty) {
  if (!state || state.phase !== TOURNAMENT_PHASES.LOBBY) return fail('started');
  if (!isTournamentHost(state, actorId)) return fail('host-only');
  if (!T.botDifficulties.includes(difficulty)) return fail('invalid');
  if (state.settings.botDifficulty === difficulty) return ok(state);
  return ok(bump(state, { settings: { ...state.settings, botDifficulty: difficulty } }));
}

export function setTournamentMatchSeconds(state, actorId, seconds) {
  if (!state || state.phase !== TOURNAMENT_PHASES.LOBBY) return fail('started');
  if (!isTournamentHost(state, actorId)) return fail('host-only');
  const value = Math.round(Number(seconds));
  if (!CONFIG.match.durationOptions.includes(value)) return fail('invalid');
  if (state.settings.matchSeconds === value) return ok(state);
  return ok(bump(state, { settings: { ...state.settings, matchSeconds: value } }));
}

// Leaving the lobby: the host leaving ends the room, any guest is removed.
export function leaveTournamentRoom(state, id) {
  if (!state) return fail('invalid');
  const player = getTournamentPlayer(state, id);
  if (!player) return fail('not-found');
  if (state.phase !== TOURNAMENT_PHASES.LOBBY) return fail('started');
  if (player.isHost) {
    return ok(
      bump(state, {
        phase: TOURNAMENT_PHASES.CANCELLED,
        cancelReason: 'host_left',
      }),
    );
  }
  return ok(bump(state, { players: state.players.filter((row) => row.id !== id) }));
}

// --------------------------------------------------------------- bracket logic
function roundName(slots, roundIndex) {
  const names =
    slots === 4
      ? ['Yarı Final', 'Final']
      : ['Çeyrek Final', 'Yarı Final', 'Final'];
  return names[roundIndex] || 'Final';
}

function makeMatch(id, round, stage, label, homeId, awayId, now) {
  return {
    id,
    round,
    stage,
    label,
    homeId,
    awayId,
    status: 'waiting',
    readyIds: [],
    readyDeadline: now + T.readyTimeoutMs,
    startedAt: null,
    finishedAt: null,
    reports: {},
    score: null,
    liveScore: null,
    winnerId: null,
    loserId: null,
    penalty: null,
    mapId: null,
    code: null,
    simulated: false,
    botControlledIds: [],
  };
}

function getMatch(state, id) {
  return (state.matches || []).find((match) => match.id === id) || null;
}

function replaceMatch(matches, updated) {
  return matches.map((match) => (match.id === updated.id ? updated : match));
}

function isBotControlledInMatch(state, match, playerId) {
  const player = getTournamentPlayer(state, playerId);
  if (!player || player.isBot || player.away) return true;
  return Array.isArray(match.botControlledIds) && match.botControlledIds.includes(playerId);
}

function activeHumanIds(state, match) {
  return [match.homeId, match.awayId].filter(
    (playerId) => !isBotControlledInMatch(state, match, playerId),
  );
}

function matchBotStrength(player, fallbackDifficulty) {
  const difficulty = player?.isBot
    ? player.difficulty
    : player?.botDifficulty || fallbackDifficulty;
  return T.botStrength[difficulty] ?? T.botStrength.medium;
}

function shuffleWithRng(items, rng) {
  const out = [...items];
  let state = rng;
  for (let i = out.length - 1; i > 0; i -= 1) {
    const roll = nextRandom(state);
    state = roll.state;
    const j = Math.floor(roll.value * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return { items: out, rng: state };
}

function takeDraw(rng) {
  const roll = nextRandom(rng);
  return { value: roll.value, rng: roll.state };
}

// Spread bots over distinct first-round pairs whenever botCount <= pairCount,
// so bots never meet each other in round 1 when it can be avoided.
function seedBracketPairs(players, rng) {
  const humans = players.filter((player) => !player.isBot);
  const bots = players.filter((player) => player.isBot);
  let state = rng;
  let shuffled = shuffleWithRng(humans.map((player) => player.id), state);
  state = shuffled.rng;
  const humanIds = shuffled.items;
  shuffled = shuffleWithRng(bots.map((player) => player.id), state);
  state = shuffled.rng;
  const botIds = shuffled.items;

  const pairCount = (humanIds.length + botIds.length) / 2;
  const pairs = Array.from({ length: pairCount }, () => []);
  let botIndex = 0;
  // First bot goes into each pair (never two bots together while avoidable).
  for (let i = 0; i < pairCount && botIndex < botIds.length; i += 1, botIndex += 1) {
    pairs[i].push(botIds[botIndex]);
  }
  // Only if there are more bots than pairs do some pairs get a second bot.
  for (let i = 0; i < pairCount && botIndex < botIds.length; i += 1, botIndex += 1) {
    pairs[i].push(botIds[botIndex]);
  }
  let humanIndex = 0;
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < pairCount; i += 1) {
      if (pairs[i].length < 2 && humanIndex < humanIds.length) {
        pairs[i].push(humanIds[humanIndex]);
        humanIndex += 1;
      }
    }
  }

  const pairOrder = shuffleWithRng(pairs, state);
  state = pairOrder.rng;
  const ordered = pairOrder.items.map((pair) => {
    const draw = takeDraw(state);
    state = draw.rng;
    return draw.value < 0.5 ? [pair[0], pair[1]] : [pair[1], pair[0]];
  });
  return { pairs: ordered, rng: state };
}

function botDifficultyFor(state, rng) {
  if (state.settings.botDifficulty !== 'mixed') {
    return { difficulty: state.settings.botDifficulty, rng };
  }
  const draw = takeDraw(rng);
  const pool = T.mixedBotPool;
  return {
    difficulty: pool[Math.floor(draw.value * pool.length) % pool.length],
    rng: draw.rng,
  };
}

function nextRoundPairings(state) {
  const slots = state.slots;
  const round = state.rounds[state.roundIndex];
  const matches = round.matchIds.map((id) => getMatch(state, id)).filter(Boolean);
  if (matches.some((match) => match.stage === 'final')) return null;
  const byStage = (stage) => matches.filter((match) => match.stage === stage);
  if (slots === 4) {
    const semis = byStage('semi');
    return [
      { stage: 'final', label: 'Final', homeId: semis[0].winnerId, awayId: semis[1].winnerId },
      { stage: 'third', label: 'Üçüncülük maçı', homeId: semis[0].loserId, awayId: semis[1].loserId },
    ];
  }
  if (round.index === 0) {
    const quarters = byStage('quarter');
    return [
      { stage: 'semi', label: 'Yarı final 1', homeId: quarters[0].winnerId, awayId: quarters[1].winnerId },
      { stage: 'semi', label: 'Yarı final 2', homeId: quarters[2].winnerId, awayId: quarters[3].winnerId },
    ];
  }
  const semis = byStage('semi');
  return [
    { stage: 'final', label: 'Final', homeId: semis[0].winnerId, awayId: semis[1].winnerId },
    { stage: 'third', label: 'Üçüncülük maçı', homeId: semis[0].loserId, awayId: semis[1].loserId },
  ];
}

function progressRound(state, now) {
  const round = state.rounds[state.roundIndex];
  if (!round) return state;
  const matches = round.matchIds.map((id) => getMatch(state, id)).filter(Boolean);
  if (!matches.length || !matches.every((match) => match.status === 'done')) return state;
  const final = matches.find((match) => match.stage === 'final');
  if (final) {
    const third = matches.find((match) => match.stage === 'third');
    return {
      ...state,
      phase: TOURNAMENT_PHASES.COMPLETE,
      podium: {
        first: final.winnerId,
        second: final.loserId,
        third: third?.winnerId || null,
        fourth: third?.loserId || null,
      },
    };
  }
  const pairings = nextRoundPairings(state);
  if (!pairings) return state;
  const nextRoundIndex = state.roundIndex + 1;
  const startId = state.matches.length;
  const newMatches = pairings.map((pairing, index) =>
    makeMatch(
      `m${startId + index}`,
      nextRoundIndex,
      pairing.stage,
      pairing.label,
      pairing.homeId,
      pairing.awayId,
      now,
    ),
  );
  return {
    ...state,
    roundIndex: nextRoundIndex,
    rounds: [
      ...state.rounds,
      {
        index: nextRoundIndex,
        name: roundName(state.slots, nextRoundIndex),
        matchIds: newMatches.map((match) => match.id),
      },
    ],
    matches: [...state.matches, ...newMatches],
  };
}

// Seeded coin-flip shootout: 5 kicks each, then sudden death until one side
// scores and the other misses. Used only when a knockout match is still level
// after the golden-goal window (or when a simulated bot match is level).
export function simulatePenaltyShootout(homeId, awayId, rng, maxRounds = T.penaltyMaxRounds) {
  let state = rng;
  const kick = () => {
    const draw = takeDraw(state);
    state = draw.rng;
    return draw.value < T.penaltyGoalChance;
  };
  const homeKicks = [];
  const awayKicks = [];
  let homeScore = 0;
  let awayScore = 0;
  for (let round = 0; round < 5; round += 1) {
    const homeGoal = kick();
    const awayGoal = kick();
    homeKicks.push(homeGoal);
    awayKicks.push(awayGoal);
    if (homeGoal) homeScore += 1;
    if (awayGoal) awayScore += 1;
  }
  let rounds = 0;
  while (homeScore === awayScore && rounds < maxRounds) {
    rounds += 1;
    const homeGoal = kick();
    const awayGoal = kick();
    homeKicks.push(homeGoal);
    awayKicks.push(awayGoal);
    if (homeGoal) homeScore += 1;
    if (awayGoal) awayScore += 1;
  }
  if (homeScore === awayScore) {
    // Practically unreachable safety net; one more coin decides it.
    const homeGoal = kick();
    homeKicks.push(homeGoal);
    if (homeGoal) homeScore += 1;
    else {
      awayKicks.push(true);
      awayScore += 1;
    }
  }
  const winnerId = homeScore > awayScore ? homeId : awayId;
  return {
    homeId,
    awayId,
    homeScore,
    awayScore,
    homeKicks,
    awayKicks,
    winnerId,
    rng: state,
  };
}

function settleMatchState(state, match, score, now, simulated = false) {
  const [homeGoals, awayGoals] = score;
  let next = state;
  let penalty = null;
  let winnerId;
  let loserId;
  if (homeGoals === awayGoals) {
    const shootout = simulatePenaltyShootout(match.homeId, match.awayId, next.rng);
    next = { ...next, rng: shootout.rng };
    penalty = {
      homeScore: shootout.homeScore,
      awayScore: shootout.awayScore,
      homeKicks: shootout.homeKicks,
      awayKicks: shootout.awayKicks,
      winnerId: shootout.winnerId,
      text: `${shootout.homeScore} - ${shootout.awayScore}`,
    };
    winnerId = shootout.winnerId;
    loserId = winnerId === match.homeId ? match.awayId : match.homeId;
  } else {
    winnerId = homeGoals > awayGoals ? match.homeId : match.awayId;
    loserId = winnerId === match.homeId ? match.awayId : match.homeId;
  }
  const updated = {
    ...match,
    status: 'done',
    finishedAt: now,
    startedAt: match.startedAt ?? now,
    score: [homeGoals, awayGoals],
    winnerId,
    loserId,
    penalty,
    simulated: Boolean(simulated),
  };
  return {
    ...next,
    matches: replaceMatch(next.matches, updated),
  };
}

function simulateBotOnlyMatch(state, match, now) {
  const home = getTournamentPlayer(state, match.homeId);
  const away = getTournamentPlayer(state, match.awayId);
  const homeStrength = matchBotStrength(home, state.settings.botDifficulty);
  const awayStrength = matchBotStrength(away, state.settings.botDifficulty);
  let rng = state.rng;
  const random = () => {
    const draw = takeDraw(rng);
    rng = draw.rng;
    return draw.value;
  };
  const score = simulateScore(homeStrength, awayStrength, random);
  const withRng = { ...state, rng };
  return settleMatchState(withRng, match, [score.homeGoals, score.awayGoals], now, true);
}

// Host-side tick: starts matches when every human participant is ready or the
// 20s ready deadline passed, simulates bot-vs-bot matches, advances rounds and
// ends with the podium. Returns events the host shell must act on.
export function advanceTournament(state, now = 0) {
  if (!state || state.phase !== TOURNAMENT_PHASES.ROUND) {
    return { ok: true, state, events: [] };
  }
  let next = state;
  let changed = false;
  const events = [];
  for (let guard = 0; guard < 32; guard += 1) {
    const round = next.rounds[next.roundIndex];
    if (!round) break;
    let localChanged = false;
    let started = false;
    for (const id of round.matchIds) {
      const match = getMatch(next, id);
      if (!match || match.status !== 'waiting') continue;
      const humanIds = activeHumanIds(next, match);
      if (humanIds.length === 0) {
        next = simulateBotOnlyMatch(next, match, now);
        changed = true;
        localChanged = true;
        started = true;
        continue;
      }
      const allReady = humanIds.every((playerId) => match.readyIds.includes(playerId));
      const deadlineReached =
        Number.isFinite(match.readyDeadline) && now >= match.readyDeadline;
      if (!allReady && !deadlineReached) continue;
      if (humanIds.length >= 1) {
        const botControlledIds = Array.from(
          new Set([
            ...(match.botControlledIds || []),
            ...[match.homeId, match.awayId].filter((playerId) => {
              const player = getTournamentPlayer(next, playerId);
              return Boolean(player && !player.isBot && player.away);
            }),
          ]),
        );
        const updated = {
          ...match,
          status: 'live',
          startedAt: now,
          botControlledIds,
        };
        next = { ...next, matches: replaceMatch(next.matches, updated) };
        events.push({ type: 'start-match', matchId: match.id });
        changed = true;
        localChanged = true;
        started = true;
      }
    }
    const currentRound = next.rounds[next.roundIndex];
    const currentMatches = currentRound.matchIds.map((id) => getMatch(next, id));
    if (currentMatches.every((match) => match?.status === 'done')) {
      const progressed = progressRound(next, now);
      if (progressed !== next) {
        next = progressed;
        changed = true;
        continue;
      }
    }
    if (!localChanged && !started) break;
    if (events.length && !localChanged) break;
  }
  if (changed) next = bump(next, {});
  return { ok: true, state: next, events };
}

export function startTournament(state, now = 0, options = {}) {
  if (!state || state.phase !== TOURNAMENT_PHASES.LOBBY) return fail('started');
  if (!canStartTournament(state)) return fail('not-ready');
  const heads = Array.isArray(options.heads) ? options.heads.filter(Boolean) : [];
  const humans = humanPlayers(state);
  const slots = slotsForHumans(humans.length);
  const botCount = Math.max(0, slots - humans.length);
  const players = humans.map((player) => ({ ...player }));
  let rng = state.rng;
  for (let index = 0; index < botCount; index += 1) {
    const pick = botDifficultyFor(state, rng);
    rng = pick.rng;
    let head = DEFAULT_HEAD_ID;
    if (heads.length) {
      const draw = takeDraw(rng);
      rng = draw.rng;
      head = heads[Math.floor(draw.value * heads.length) % heads.length];
    }
    const number = index + 1;
    players.push({
      id: `bot-${number}`,
      number,
      name: `Bot ${number}`,
      head,
      isHost: false,
      isBot: true,
      difficulty: pick.difficulty,
      ready: true,
      connected: true,
      away: false,
    });
  }
  const seeded = seedBracketPairs(players, rng);
  rng = seeded.rng;
  const stageNames =
    slots === 4
      ? [
          ['semi', 'Yarı final 1'],
          ['semi', 'Yarı final 2'],
        ]
      : [
          ['quarter', 'Çeyrek final 1'],
          ['quarter', 'Çeyrek final 2'],
          ['quarter', 'Çeyrek final 3'],
          ['quarter', 'Çeyrek final 4'],
        ];
  const matches = seeded.pairs.map((pair, index) =>
    makeMatch(
      `m${index}`,
      0,
      stageNames[index][0],
      stageNames[index][1],
      pair[0],
      pair[1],
      now,
    ),
  );
  const started = bump(state, {
    phase: TOURNAMENT_PHASES.ROUND,
    players,
    slots,
    rng,
    rounds: [
      {
        index: 0,
        name: roundName(slots, 0),
        matchIds: matches.map((match) => match.id),
      },
    ],
    matches,
    roundIndex: 0,
    bracket: { slots },
    podium: null,
    cancelReason: null,
  });
  return advanceTournament(started, now);
}

export function markMatchReady(state, matchId, playerId, now = 0) {
  if (!state || state.phase !== TOURNAMENT_PHASES.ROUND) return fail('not-round');
  const match = getMatch(state, matchId);
  if (!match) return fail('not-found');
  if (match.status !== 'waiting') return advanceTournament(state, now);
  const player = getTournamentPlayer(state, playerId);
  if (!player || player.isBot || (match.homeId !== playerId && match.awayId !== playerId)) {
    return fail('not-player');
  }
  if (match.readyIds.includes(playerId)) return advanceTournament(state, now);
  const updated = { ...match, readyIds: [...match.readyIds, playerId] };
  const next = bump(state, { matches: replaceMatch(state.matches, updated) });
  const advanced = advanceTournament(next, now);
  return { ok: true, state: advanced.state, events: advanced.events };
}

export function setMatchRendezvous(
  state,
  matchId,
  hostPlayerId,
  code,
  mapId = null,
  now = 0,
) {
  if (!state || state.phase !== TOURNAMENT_PHASES.ROUND) return fail('not-round');
  const match = getMatch(state, matchId);
  if (!match) return fail('not-found');
  if (match.status !== 'starting') return fail('not-starting');
  if (match.homeId !== hostPlayerId) return fail('not-host');
  if (typeof code !== 'string' || !code.trim()) return fail('invalid-code');
  const updated = {
    ...match,
    status: 'live',
    code: code.trim(),
    mapId: typeof mapId === 'string' && mapId ? mapId : null,
    startedAt: now,
  };
  const next = bump(state, { matches: replaceMatch(state.matches, updated) });
  return {
    ok: true,
    state: next,
    events: [
      {
        type: 'join-match',
        matchId,
        playerId: match.awayId,
        code: updated.code,
        mapId: updated.mapId,
      },
    ],
  };
}

function sameScore(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a[0] === b[0] && a[1] === b[1];
}

export function reportMatchResult(state, matchId, reporterId, score, now = 0) {
  if (!state || state.phase !== TOURNAMENT_PHASES.ROUND) return fail('not-round');
  const match = getMatch(state, matchId);
  if (!match) return fail('not-found');
  if (match.status !== 'live') return fail('not-live');
  const reporter = getTournamentPlayer(state, reporterId);
  if (!reporter || reporter.isBot) return fail('not-player');
  if (match.homeId !== reporterId && match.awayId !== reporterId) {
    return fail('not-player');
  }
  if (isBotControlledInMatch(state, match, reporterId)) return fail('not-player');
  if (
    !Array.isArray(score) ||
    score.length !== 2 ||
    !score.every((value) => Number.isInteger(value) && value >= 0 && value <= 99)
  ) {
    return fail('invalid-score');
  }
  const humanIds = activeHumanIds(state, match);
  const reports = { ...(match.reports || {}), [reporterId]: [score[0], score[1]] };
  const withReportMatch = { ...match, reports };
  let next = bump(state, { matches: replaceMatch(state.matches, withReportMatch) });

  if (humanIds.length === 1) {
    next = settleMatchState(next, getMatch(next, matchId), score, now, false);
    const advanced = advanceTournament(next, now);
    return { ok: true, state: advanced.state, events: advanced.events };
  }

  if (!humanIds.every((playerId) => Array.isArray(reports[playerId]))) {
    return { ok: true, state: next, events: [] };
  }
  const events = [];
  const hostReport = reports[match.homeId];
  const guestReport = reports[match.awayId];
  if (!sameScore(hostReport, guestReport)) {
    events.push({
      type: 'warning',
      message: `Turnuva sonucu uyuşmazlığı (${matchId}): ev sahibi ${hostReport.join('-')} ile konuk ${guestReport.join('-')} farklı; ev sahibinin skoru kullanıldı.`,
    });
  }
  next = settleMatchState(next, getMatch(next, matchId), hostReport, now, false);
  const advanced = advanceTournament(next, now);
  return { ok: true, state: advanced.state, events: [...events, ...advanced.events] };
}

// Central host authority: the host simulation owns every match result (no
// player reports). Settles ties with the seeded shootout and advances rounds.
export function completeTournamentMatch(state, matchId, score, now = 0) {
  if (!state || state.phase !== TOURNAMENT_PHASES.ROUND) return fail('not-round');
  const match = getMatch(state, matchId);
  if (!match) return fail('not-found');
  if (match.status !== 'live') return fail('not-live');
  if (
    !Array.isArray(score) ||
    score.length !== 2 ||
    !score.every((value) => Number.isInteger(value) && value >= 0 && value <= 99)
  ) {
    return fail('invalid-score');
  }
  let next = bump(state, {});
  next = settleMatchState(next, getMatch(next, matchId), score, now, false);
  return advanceTournament(next, now);
}

export function recordTournamentLiveScore(state, matchId, reporterId, score) {
  if (!state || state.phase !== TOURNAMENT_PHASES.ROUND) return fail('not-round');
  const match = getMatch(state, matchId);
  if (!match) return fail('not-found');
  if (match.status !== 'live') return fail('not-live');
  if (!activeHumanIds(state, match).includes(reporterId)) return fail('not-player');
  if (
    !Array.isArray(score) ||
    score.length !== 2 ||
    !score.every((value) => Number.isInteger(value) && value >= 0 && value <= 99)
  ) {
    return fail('invalid-score');
  }
  if (
    Array.isArray(match.liveScore) &&
    match.liveScore[0] === score[0] &&
    match.liveScore[1] === score[1]
  ) {
    return ok(state);
  }
  return ok(
    bump(state, {
      matches: replaceMatch(state.matches, {
        ...match,
        liveScore: [score[0], score[1]],
      }),
    }),
  );
}

function pickAwayBotDifficulty(state, rng) {
  if (state.settings.botDifficulty !== 'mixed') {
    return { difficulty: state.settings.botDifficulty, rng };
  }
  const draw = takeDraw(rng);
  return {
    difficulty:
      T.mixedBotPool[Math.floor(draw.value * T.mixedBotPool.length) % T.mixedBotPool.length],
    rng: draw.rng,
  };
}

// A player disconnected/left during the tournament. Mark them away (bot takes
// over their character at the current score), start the 30s reconnect window.
// The central host simulation replaces a live side with a bot on receipt of
// replace-with-bot; future matches treat an away human as bot-controlled.
export function handleTournamentDisconnect(state, playerId, now = 0) {
  if (!state || state.phase !== TOURNAMENT_PHASES.ROUND) return fail('not-round');
  const player = getTournamentPlayer(state, playerId);
  if (!player || player.isBot) return fail('not-player');
  if (player.away) return { ok: true, state, events: [] };
  const picked = pickAwayBotDifficulty(state, state.rng);
  const updatedPlayer = {
    ...player,
    connected: false,
    away: true,
    awayUntil: now + T.reconnectWindowMs,
    reconnectExpired: false,
    botDifficulty: picked.difficulty,
  };
  let next = bump(state, {
    rng: picked.rng,
    players: state.players.map((row) => (row.id === playerId ? updatedPlayer : row)),
  });
  const events = [];
  const round = next.rounds[next.roundIndex];
  const activeMatch = round
    ? round.matchIds
        .map((id) => getMatch(next, id))
        .find(
          (match) =>
            match &&
            match.status !== 'done' &&
            (match.homeId === playerId || match.awayId === playerId),
        )
    : null;
  if (!activeMatch) return { ok: true, state: next, events };

  if (activeMatch.status === 'waiting' || activeMatch.status === 'starting') {
    if (activeMatch.status === 'starting') {
      next = {
        ...next,
        matches: replaceMatch(next.matches, {
          ...activeMatch,
          status: 'waiting',
          startedAt: null,
          code: null,
          mapId: null,
        }),
      };
    }
    const advanced = advanceTournament(next, now);
    return { ok: true, state: advanced.state, events: [...events, ...advanced.events] };
  }

  if (activeMatch.status !== 'live') return { ok: true, state: next, events };
  const botControlledIds = Array.from(
    new Set([...(activeMatch.botControlledIds || []), playerId]),
  );
  const updatedMatch = { ...activeMatch, botControlledIds };
  next = { ...next, matches: replaceMatch(next.matches, updatedMatch) };
  events.push({
    type: 'replace-with-bot',
    matchId: updatedMatch.id,
    playerId,
    botDifficulty: updatedPlayer.botDifficulty,
  });
  return { ok: true, state: next, events };
}

// Reconnect within reconnectWindowMs. If their current live match was already
// handed to a bot, the host simulation hands control back at the next dead
// ball (goal/kickoff); otherwise they are immediately active for the next match.
export function reconnectTournamentPlayer(state, playerId, now = 0) {
  if (!state || state.phase !== TOURNAMENT_PHASES.ROUND) return fail('not-round');
  const player = getTournamentPlayer(state, playerId);
  if (!player || player.isBot) return fail('not-found');
  if (!player.away && player.connected !== false) return fail('already-connected');
  if (
    player.reconnectExpired ||
    !Number.isFinite(player.awayUntil) ||
    now > player.awayUntil
  ) {
    return fail('expired');
  }
  const updated = {
    ...player,
    connected: true,
    away: false,
    awayUntil: null,
    reconnectExpired: false,
  };
  const next = bump(state, {
    players: state.players.map((row) => (row.id === playerId ? updated : row)),
  });
  const events = [{ type: 'reconnected', playerId }];
  const round = next.rounds[next.roundIndex];
  const liveMatch = round
    ? round.matchIds
        .map((id) => getMatch(next, id))
        .find(
          (match) =>
            match &&
            match.status === 'live' &&
            (match.botControlledIds || []).includes(playerId),
        )
    : null;
  if (liveMatch) {
    events.push({ type: 'handback-pending', matchId: liveMatch.id, playerId });
  }
  return { ok: true, state: next, events };
}

// Called by the host simulation when the next dead ball lets a reconnected
// human take their side back from the bot.
export function clearMatchBotControl(state, matchId, playerId) {
  if (!state || state.phase !== TOURNAMENT_PHASES.ROUND) return fail('not-round');
  const match = getMatch(state, matchId);
  if (!match) return fail('not-found');
  if (!(match.botControlledIds || []).includes(playerId)) return ok(state);
  const updated = {
    ...match,
    botControlledIds: match.botControlledIds.filter((id) => id !== playerId),
  };
  return ok(bump(state, { matches: replaceMatch(state.matches, updated) }));
}

export function expireTournamentDisconnects(state, now = 0) {
  if (!state || state.phase !== TOURNAMENT_PHASES.ROUND) {
    return { ok: true, state, events: [] };
  }
  let changed = false;
  const players = state.players.map((player) => {
    if (
      player.away &&
      Number.isFinite(player.awayUntil) &&
      now >= player.awayUntil
    ) {
      changed = true;
      return {
        ...player,
        awayUntil: null,
        reconnectExpired: true,
        connected: false,
      };
    }
    return player;
  });
  if (!changed) return { ok: true, state, events: [] };
  return { ok: true, state: bump(state, { players }), events: [] };
}

export function cancelTournament(state, reason = 'host_left') {
  if (!state) return fail('invalid');
  if (state.phase === TOURNAMENT_PHASES.COMPLETE) return fail('complete');
  return ok(bump(state, { phase: TOURNAMENT_PHASES.CANCELLED, cancelReason: reason }));
}
