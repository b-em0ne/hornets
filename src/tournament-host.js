// Dedicated tournament host simulation. Runs up to maxParallelMatches
// independent matches with the existing createMatch/advance/bot code. No DOM,
// no PeerJS: snapshots and reliable events go out through injected callbacks.
import { createBot } from './bot.js';
import { CONFIG } from './config.js';
import { advance, createMatch } from './game.js';
import { DEFAULT_HEAD_ID } from './heads.js';
import { resolveTournamentMapEntry } from './tournament.js';

const T = CONFIG.tournament;
const TPS = CONFIG.loop.ticksPerSecond;

const IDLE_INPUT = Object.freeze({
  left: false,
  right: false,
  jump: false,
  kick: false,
  fireShot: false,
});

function cleanInput(input) {
  return {
    left: Boolean(input?.left),
    right: Boolean(input?.right),
    jump: Boolean(input?.jump),
    kick: Boolean(input?.kick),
    fireShot: Boolean(input?.fireShot),
  };
}

function hashString(value) {
  let hash = 2166136261;
  const text = String(value);
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function isDeadBall(game) {
  return game.phase === 'goal' || game.phase === 'kickoff';
}

const FALLBACK_MAP = {
  id: 'classic',
  name: 'Klasik Arena',
  background: null,
  barrierLayout: 'none',
};

export function createTournamentHost(options = {}) {
  const maps =
    Array.isArray(options.maps) && options.maps.length
      ? options.maps
      : [FALLBACK_MAP];
  const random =
    typeof options.random === 'function' ? options.random : Math.random;
  const localPlayerId = options.localPlayerId || null;
  const maxParallel = Math.max(
    1,
    Math.floor(Number(options.maxParallel) || T.maxParallelMatches),
  );
  const snapshotHz = Math.max(
    1,
    Math.min(TPS, Math.floor(Number(options.snapshotHz) || T.matchSnapshotHz)),
  );
  const hostViewHz = Math.max(
    1,
    Math.min(TPS, Math.floor(Number(options.hostViewHz) || T.hostViewHz)),
  );
  const snapshotEveryTicks = Math.max(1, Math.round(TPS / snapshotHz));
  const hostViewEveryTicks = Math.max(1, Math.round(TPS / hostViewHz));

  const runs = new Map();
  const queue = [];
  let latestState = null;
  let paused = false;
  let lastMapId = null;
  let viewAccum = 0;
  let runtimeCounter = 0;

  const emit = (name, ...args) => {
    if (typeof options[name] === 'function') options[name](...args);
  };

  function setState(state) {
    if (state && typeof state === 'object') latestState = state;
  }

  function pickMap() {
    if (maps.length === 1) {
      lastMapId = maps[0].id;
      return resolveTournamentMapEntry(maps[0].id, maps);
    }
    let index = Math.floor(random() * maps.length) % maps.length;
    if (maps[index].id === lastMapId) {
      index = (index + 1) % maps.length;
    }
    lastMapId = maps[index].id;
    return resolveTournamentMapEntry(lastMapId, maps);
  }

  function sideForPlayer(state, match, index) {
    const playerId = index === 0 ? match.homeId : match.awayId;
    const player = (state.players || []).find((row) => row.id === playerId) || null;
    const isBotPlayer = !player || player.isBot;
    const controlledByBot =
      isBotPlayer ||
      Boolean(player.away) ||
      (match.botControlledIds || []).includes(playerId);
    const difficulty = isBotPlayer
      ? player?.difficulty ||
        (state.settings?.botDifficulty === 'mixed'
          ? T.awayBotDifficulty
          : state.settings?.botDifficulty) ||
        T.awayBotDifficulty
      : player?.botDifficulty || T.awayBotDifficulty;
    const kind = controlledByBot ? 'bot' : 'human';
    const pendingHumanId =
      kind === 'bot' &&
      !isBotPlayer &&
      !player.away &&
      player.connected !== false
        ? playerId
        : null;
    const seed = hashString(`${state.seed}:${match.id}:${index}`);
    return {
      index,
      playerId,
      kind,
      botDifficulty: difficulty,
      bot:
        kind === 'bot'
          ? createBot({
              difficulty,
              playerIndex: index,
              seed: (seed ^ CONFIG.bot.seedSalt) >>> 0,
            })
          : null,
      input: { ...IDLE_INPUT },
      lastInputSeq: -1,
      lastInputTick: 0,
      pendingHumanId,
      head: player?.head || DEFAULT_HEAD_ID,
    };
  }

  function snapshotRecipients(runtime) {
    return runtime.sides.filter(
      (side) => side.kind === 'human' && side.playerId !== localPlayerId,
    );
  }

  function broadcastSnapshot(runtime) {
    runtime.seq += 1;
    const message = {
      t: 'snap',
      v: T.protocolVersion,
      matchId: runtime.matchId,
      seq: runtime.seq,
      state: runtime.game,
    };
    for (const side of snapshotRecipients(runtime)) {
      emit('sendSnapshot', side.playerId, message);
    }
  }

  function startRuntime(request) {
    const state = latestState;
    if (!state) return false;
    const match = (state.matches || []).find((item) => item.id === request.matchId);
    if (!match || match.status !== 'live') return false;
    const map = pickMap();
    const sides = [
      sideForPlayer(state, match, 0),
      sideForPlayer(state, match, 1),
    ];
    const heads = [sides[0].head, sides[1].head];
    const matchSeconds =
      options.matchSeconds ??
      state.settings?.matchSeconds ??
      T.tournamentMatchSeconds;
    const goldenGoalSeconds =
      options.goldenGoalSeconds ?? T.knockoutGoldenGoalSeconds;
    const seed = hashString(`${state.seed || 1}:${match.id}:${runtimeCounter}`);
    runtimeCounter += 1;
    const hasBot = sides.some((side) => side.kind !== 'human');
    const home = (state.players || []).find((row) => row.id === match.homeId);
    const away = (state.players || []).find((row) => row.id === match.awayId);
    const game = createMatch({
      phase: 'kickoff',
      mode: hasBot ? 'bot' : 'online',
      botDifficulty: sides[1].botDifficulty || sides[0].botDifficulty || null,
      heads,
      teamNames: [home?.name || 'Ev', away?.name || 'Deplasman'],
      map: map.id,
      mapName: map.name,
      background: map.background || null,
      barrierLayout: map.barrierLayout || 'none',
      barrierLocked: true,
      seed,
      durationTicks: Math.max(1, Math.round(matchSeconds * TPS)),
      goldenGoalEnabled: true,
      goldenGoalLimitTicks: Math.max(
        1,
        Math.round(goldenGoalSeconds * TPS),
      ),
    });
    const humanParticipantIds = [match.homeId, match.awayId].filter((playerId) => {
      const player = (state.players || []).find((row) => row.id === playerId);
      return Boolean(player && !player.isBot);
    });
    const runtime = {
      matchId: match.id,
      homeId: match.homeId,
      awayId: match.awayId,
      sides,
      heads,
      mapId: map.id,
      matchSeconds,
      humanParticipantIds,
      game,
      prevGame: game,
      seq: 0,
      snapshotAccumulator: 0,
      startedAt: game.tick,
      lastScorerCheck: `${game.score[0]}:${game.score[1]}`,
    };
    runs.set(match.id, runtime);
    emit('onMatchStart', {
      matchId: runtime.matchId,
      homeId: runtime.homeId,
      awayId: runtime.awayId,
      mapId: runtime.mapId,
      matchSeconds: runtime.matchSeconds,
      heads: runtime.heads,
      humanIds: humanParticipantIds,
      activeHumanIds: sides
        .filter((side) => side.kind === 'human')
        .map((side) => side.playerId),
    });
    broadcastSnapshot(runtime);
    emitLive();
    return true;
  }

  function startQueued() {
    while (queue.length && runs.size < maxParallel) {
      const request = queue.shift();
      const state = latestState;
      const match = state?.matches?.find((item) => item.id === request.matchId);
      if (!match || match.status !== 'live') continue;
      if (runs.has(request.matchId)) continue;
      startRuntime(request);
    }
  }

  function scheduleMatch(state, matchId) {
    setState(state);
    if (!matchId) return false;
    const match = latestState?.matches?.find((item) => item.id === matchId);
    if (!match || match.status !== 'live') return false;
    if (runs.has(matchId) || queue.some((item) => item.matchId === matchId)) {
      return true;
    }
    if (runs.size < maxParallel) startRuntime({ matchId });
    else queue.push({ matchId });
    return true;
  }

  function setInput(matchId, playerId, input, seq = null) {
    const runtime = runs.get(matchId);
    if (!runtime) return false;
    const side = runtime.sides.find((item) => item.playerId === playerId);
    if (!side || side.kind !== 'human') return false;
    if (Number.isInteger(seq)) {
      if (seq <= side.lastInputSeq) return false;
      side.lastInputSeq = seq;
    }
    side.input = cleanInput(input);
    side.lastInputTick = runtime.game.tick;
    return true;
  }

  function setLocalInput(playerId, input) {
    if (!localPlayerId || playerId !== localPlayerId) return false;
    for (const runtime of runs.values()) {
      const side = runtime.sides.find((item) => item.playerId === playerId);
      if (!side || side.kind !== 'human') continue;
      side.input = cleanInput(input);
      side.lastInputTick = runtime.game.tick;
      return true;
    }
    return false;
  }

  function replaceWithBot(matchId, playerId, difficulty) {
    const runtime = runs.get(matchId);
    if (!runtime) return false;
    const side = runtime.sides.find((item) => item.playerId === playerId);
    if (!side) return false;
    const botDifficulty =
      difficulty || side.botDifficulty || T.awayBotDifficulty;
    side.kind = 'bot';
    side.botDifficulty = botDifficulty;
    side.bot = createBot({
      difficulty: botDifficulty,
      playerIndex: side.index,
      seed: hashString(`${runtime.game.seed}:${matchId}:${playerId}:bot`),
    });
    side.input = { ...IDLE_INPUT };
    side.pendingHumanId = null;
    return true;
  }

  function queueHandback(matchId, playerId) {
    const runtime = runs.get(matchId);
    if (!runtime) return false;
    const side = runtime.sides.find((item) => item.playerId === playerId);
    if (!side || side.kind !== 'bot') return false;
    side.pendingHumanId = playerId;
    return true;
  }

  function liveSummaries() {
    return [...runs.values()].map((runtime) => ({
      matchId: runtime.matchId,
      homeId: runtime.homeId,
      awayId: runtime.awayId,
      score: [runtime.game.score[0], runtime.game.score[1]],
      timeLeft: Math.max(0, Math.ceil(runtime.game.clockTicks / TPS)),
      phase: runtime.game.phase,
      mapId: runtime.mapId,
    }));
  }

  function emitLive() {
    emit('onLiveUpdate', liveSummaries());
  }

  function finishRuntime(runtime) {
    broadcastSnapshot(runtime);
    runs.delete(runtime.matchId);
    emit('onMatchFinished', {
      matchId: runtime.matchId,
      homeId: runtime.homeId,
      awayId: runtime.awayId,
      score: [runtime.game.score[0], runtime.game.score[1]],
      humanIds: runtime.humanParticipantIds,
    });
    emitLive();
  }

  function stepRuntime(runtime) {
    const game = runtime.game;
    const inputs = new Array(2);
    for (const side of runtime.sides) {
      if (side.kind === 'bot') {
        inputs[side.index] = cleanInput(side.bot.input(game));
      } else {
        const stale = game.tick - side.lastInputTick > T.inputTimeoutTicks;
        inputs[side.index] = stale
          ? { ...IDLE_INPUT }
          : { ...side.input };
      }
    }
    const previous = game;
    const next = advance(game, inputs);
    runtime.prevGame = previous;
    runtime.game = next;

    // Hand a bot-controlled side back to a reconnected human at the next dead
    // ball (goal pause / kickoff).
    if (isDeadBall(next)) {
      for (const side of runtime.sides) {
        if (side.kind !== 'bot' || !side.pendingHumanId) continue;
        const playerId = side.pendingHumanId;
        side.pendingHumanId = null;
        side.kind = 'human';
        side.bot = null;
        side.input = { ...IDLE_INPUT };
        side.lastInputSeq = -1;
        side.lastInputTick = next.tick;
        emit('onHandback', {
          matchId: runtime.matchId,
          playerId,
          homeId: runtime.homeId,
          awayId: runtime.awayId,
          mapId: runtime.mapId,
          matchSeconds: runtime.matchSeconds,
          heads: runtime.heads,
          humanIds: runtime.humanParticipantIds,
        });
        broadcastSnapshot(runtime);
        break;
      }
    }

    const scoreKey = `${next.score[0]}:${next.score[1]}`;
    if (scoreKey !== runtime.lastScorerCheck) {
      runtime.lastScorerCheck = scoreKey;
      emit('onMatchGoal', {
        matchId: runtime.matchId,
        score: [next.score[0], next.score[1]],
        scorer: next.lastScorer,
        timeLeft: Math.max(0, Math.ceil(next.clockTicks / TPS)),
        phase: next.phase,
      });
    }

    runtime.snapshotAccumulator += 1;
    if (runtime.snapshotAccumulator >= snapshotEveryTicks) {
      runtime.snapshotAccumulator = 0;
      broadcastSnapshot(runtime);
    }
    if (next.phase === 'gameover') finishRuntime(runtime);
  }

  function tick() {
    if (paused) return 0;
    let stepped = 0;
    for (const runtime of [...runs.values()]) {
      if (runs.get(runtime.matchId) !== runtime) continue;
      stepRuntime(runtime);
      stepped += 1;
    }
    viewAccum += 1;
    if (viewAccum >= hostViewEveryTicks) {
      viewAccum = 0;
      emitLive();
    }
    startQueued();
    return stepped;
  }

  function getRuntime(matchId) {
    return runs.get(matchId) || null;
  }

  function getLocalRuntime(playerId = localPlayerId) {
    if (!playerId) return null;
    for (const runtime of runs.values()) {
      const side = runtime.sides.find(
        (item) => item.playerId === playerId && item.kind === 'human',
      );
      if (side) return runtime;
    }
    return null;
  }

  function clear() {
    runs.clear();
    queue.length = 0;
    latestState = null;
    paused = false;
    viewAccum = 0;
  }

  return {
    setState,
    scheduleMatch,
    setInput,
    setLocalInput,
    replaceWithBot,
    queueHandback,
    tick,
    clear,
    setPaused(value) {
      paused = Boolean(value);
      return paused;
    },
    isPaused: () => paused,
    getRuntime,
    getLocalRuntime,
    getLiveSummaries: liveSummaries,
    getActiveCount: () => runs.size,
    getQueuedCount: () => queue.length,
    getMaxParallel: () => maxParallel,
  };
}
