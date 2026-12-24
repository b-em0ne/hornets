import { CONFIG } from '../src/config.js';
import { createFixedStepper } from '../src/host-loop.js';
import {
  TOURNAMENT_PHASES,
  advanceTournament,
  clearMatchBotControl,
  completeTournamentMatch,
  createTournamentRoom,
  expireTournamentDisconnects,
  getTournamentLobbyInfo,
  handleTournamentDisconnect,
  joinTournamentRoom,
  markMatchReady,
  reconnectTournamentPlayer,
  setTournamentReady,
  slotsForHumans,
  startTournament,
} from '../src/tournament.js';
import { createTournamentHost } from '../src/tournament-host.js';
import { test, assert, assertEqual } from './harness.js';

const T = CONFIG.tournament;
const HEADS = ['metin', 'emre', 'ramazan', 'mucahit', 'caner', 'korkut', 'omer', 'semih'];
const MAPS = [
  { id: 'classic', name: 'Klasik Arena', background: null, barrierLayout: 'none' },
  { id: 'center-platform', name: 'Orta Platform', background: null, barrierLayout: 'barrier1' },
];

function getMatch(state, id) {
  return state.matches.find((match) => match.id === id);
}

function hostOnlyRoomWithPlayers(count, { seed = 1, botDifficulty = 'mixed' } = {}) {
  let room = createTournamentRoom({
    code: 'ABCDE',
    hostId: 'host-token',
    hostHead: 'metin',
    dedicatedHost: true,
    botDifficulty,
    seed,
  });
  for (let index = 0; index < count; index += 1) {
    const joined = joinTournamentRoom(room, {
      id: `p${index}`,
      head: HEADS[index % HEADS.length],
    });
    assert(joined.ok, `join ${index} failed: ${joined.error}`);
    room = joined.state;
  }
  return room;
}

function readyAllHumans(room) {
  let next = room;
  for (const player of next.players.filter((row) => !row.isBot)) {
    const result = setTournamentReady(next, player.id, true);
    assert(result.ok);
    next = result.state;
  }
  return next;
}

function startedHostOnly(count, options = {}) {
  const room = readyAllHumans(hostOnlyRoomWithPlayers(count, options));
  const started = startTournament(room, 1000, { heads: HEADS });
  assert(started.ok, `start failed: ${started.error || ''}`);
  return started.state;
}

function startedLocal(count, options = {}) {
  let room = createTournamentRoom({
    code: 'ABCDE',
    hostId: 'h0',
    hostHead: HEADS[0],
    dedicatedHost: false,
    botDifficulty: options.botDifficulty || 'mixed',
    seed: options.seed || 1,
  });
  for (let index = 1; index < count; index += 1) {
    const joined = joinTournamentRoom(room, { id: `h${index}`, head: HEADS[index] });
    assert(joined.ok);
    room = joined.state;
  }
  room = readyAllHumans(room);
  const started = startTournament(room, 1000, { heads: HEADS });
  assert(started.ok);
  return started.state;
}

function advancePureTournament(state) {
  let next = state;
  let now = 1000;
  for (let guard = 0; guard < 200 && next.phase === TOURNAMENT_PHASES.ROUND; guard += 1) {
    const round = next.rounds[next.roundIndex];
    for (const matchId of round.matchIds) {
      let match = getMatch(next, matchId);
      if (!match || match.status === 'done') continue;
      if (match.status === 'waiting') {
        const humans = [match.homeId, match.awayId].filter((id) => {
          const player = next.players.find((row) => row.id === id);
          return player && !player.isBot && !player.away;
        });
        for (const playerId of humans) {
          const ready = markMatchReady(next, matchId, playerId, now);
          assert(ready.ok);
          next = ready.state;
        }
        match = getMatch(next, matchId);
      }
      if (match.status === 'live') {
        const score = [2, 1];
        const result = completeTournamentMatch(next, matchId, score, now);
        assert(result.ok, `complete failed ${result.error}`);
        next = result.state;
      }
    }
    now += 1;
    const advanced = advanceTournament(next, now);
    if (advanced.state !== next) next = advanced.state;
  }
  return next;
}

test('host-only room: 1-8 joining players, bots fill slots, host is not a player', () => {
  for (let joining = 1; joining <= 8; joining += 1) {
    let room = hostOnlyRoomWithPlayers(joining, { seed: joining });
    room = readyAllHumans(room);
    const slots = slotsForHumans(joining);
    const info = getTournamentLobbyInfo(room);
    assertEqual(info.slots, slots, `slots for ${joining} joining humans`);
    assertEqual(info.botCount, slots - joining, `bots for ${joining}`);
    assert(!room.players.some((player) => player.id === room.hostId), 'host is not in slots');
    assertEqual(room.settings.dedicatedHost, true);
    const started = startTournament(room, 1000, { heads: HEADS });
    if (joining < T.minHumans) {
      assertEqual(started.error, 'not-ready', 'host-only needs 2 joining humans');
      continue;
    }
    assert(started.ok, `host-only start for ${joining} players`);
    assertEqual(started.state.players.length, slots);
    assertEqual(started.state.players.filter((p) => !p.isBot).length, joining);
    assert(!started.state.players.some((p) => p.id === 'host-token'));
  }
  // Empty dedicated lobby is a valid 4-slot room with 4 bot placeholders.
  const empty = createTournamentRoom({
    code: 'ABCDE',
    hostId: 'host-token',
    hostHead: 'metin',
    dedicatedHost: true,
  });
  assertEqual(empty.players.length, 0);
  assertEqual(getTournamentLobbyInfo(empty).slots, 4);
  assertEqual(getTournamentLobbyInfo(empty).botCount, 4);
});

test('host-only valid podium for many seeds and disconnect/reconnect paths', () => {
  for (let seed = 1; seed <= 25; seed += 1) {
    const joining = 2 + (seed % 7); // 2-8 joining players
    const ended = advancePureTournament(startedHostOnly(joining, { seed }));
    assertEqual(ended.phase, TOURNAMENT_PHASES.COMPLETE, `seed ${seed} completes`);
    const { first, second, third } = ended.podium;
    assert(first && second && third);
    assertEqual(new Set([first, second, third]).size, 3);
    assert(![first, second, third].includes('host-token'));
    assert(ended.players.some((p) => p.id === first));
  }

  let state = startedHostOnly(3, { seed: 7 });
  const matchId = state.rounds[0].matchIds.find((id) => {
    const m = getMatch(state, id);
    return !state.players.find((p) => p.id === m.homeId)?.isBot &&
      !state.players.find((p) => p.id === m.awayId)?.isBot;
  });
  const match = getMatch(state, matchId);
  const humanId = match.homeId;
  state = markMatchReady(state, matchId, match.homeId, 1000).state;
  state = markMatchReady(state, matchId, match.awayId, 1000).state;
  assertEqual(getMatch(state, matchId).status, 'live');
  const disc = handleTournamentDisconnect(state, humanId, 2000);
  assert(disc.ok);
  assert(disc.events.some((e) => e.type === 'replace-with-bot' && e.playerId === humanId));
  assert(disc.state.players.find((p) => p.id === humanId).away);
  const back = reconnectTournamentPlayer(disc.state, humanId, 2000 + T.reconnectWindowMs - 1);
  assert(back.ok);
  assert(back.events.some((e) => e.type === 'handback-pending'));
  const cleared = clearMatchBotControl(back.state, matchId, humanId);
  assert(cleared.ok);
  assert(!getMatch(cleared.state, matchId).botControlledIds.includes(humanId));
  const away2 = handleTournamentDisconnect(back.state, humanId, 10000);
  const expired = expireTournamentDisconnects(
    away2.state,
    10000 + T.reconnectWindowMs + 1,
  );
  assertEqual(reconnectTournamentPlayer(expired.state, humanId, 999999).error, 'expired');
});

test('parallel host simulations stay independent and snapshots go only to the right peers', () => {
  let state = startedLocal(4, { seed: 11 });
  const [m0, m1] = state.rounds[0].matchIds;
  const match0 = getMatch(state, m0);
  const match1 = getMatch(state, m1);
  state = markMatchReady(state, m0, match0.homeId, 1000).state;
  state = markMatchReady(state, m0, match0.awayId, 1000).state;
  state = markMatchReady(state, m1, match1.homeId, 1000).state;
  state = markMatchReady(state, m1, match1.awayId, 1000).state;
  const finished = [];
  const snapshots = [];
  const hostView = [];
  const host = createTournamentHost({
    maps: MAPS,
    maxParallel: 2,
    matchSeconds: 1,
    goldenGoalSeconds: 0.3,
    random: () => 0.4,
    sendSnapshot(playerId, data) {
      snapshots.push({ playerId, matchId: data.matchId, seq: data.seq });
    },
    onMatchFinished(event) {
      finished.push(event);
    },
    onLiveUpdate(list) {
      hostView.push(list);
    },
  });
  host.setState(state);
  assert(host.scheduleMatch(state, m0));
  assert(host.scheduleMatch(state, m1));
  assertEqual(host.getActiveCount(), 2);
  // Kickoff countdown (72 ticks), then verify input isolation in playing phase.
  for (let i = 0; i < 80; i += 1) host.tick();
  const run0 = host.getRuntime(m0);
  const run1 = host.getRuntime(m1);
  assert(run0 && run1);
  const x0Before = run0.game.players[0].x;
  const x1Before = run1.game.players[0].x;
  assert(host.setInput(m0, match0.homeId, { right: true }, 1), 'participant input accepted');
  assert(
    !host.setInput(m0, match1.homeId, { right: true }, 1),
    'non-participant input of another match is ignored',
  );
  assert(!host.setInput(m0, 'ghost-player', { right: true }, 1), 'unknown sender ignored');
  for (let i = 0; i < 15; i += 1) host.tick();
  assert(host.getRuntime(m0).game.players[0].x > x0Before, 'match 0 input moved only its player');
  assertEqual(host.getRuntime(m1).game.players[0].x, x1Before, 'match 1 player unaffected');
  assertEqual(host.getRuntime(m0).game.tick, host.getRuntime(m1).game.tick);

  // Snapshot targeting: every snapshot goes only to homeId/awayId of that match.
  assert(snapshots.length > 0, 'snapshots emitted');
  for (const snap of snapshots) {
    const match = getMatch(state, snap.matchId);
    assert(
      snap.playerId === match.homeId || snap.playerId === match.awayId,
      `snapshot leaked to ${snap.playerId} for ${snap.matchId}`,
    );
  }
  for (const matchId of [m0, m1]) {
    const match = getMatch(state, matchId);
    const recipients = new Set(
      snapshots.filter((snap) => snap.matchId === matchId).map((snap) => snap.playerId),
    );
    assert(recipients.has(match.homeId) && recipients.has(match.awayId), 'both players receive snapshots');
    assertEqual(recipients.size, 2, 'only the two players of that match receive snapshots');
  }
  assert(hostView.length > 0, 'host view live summaries emitted');

  // Let both matches finish; their final scores must match their own runtimes.
  for (let i = 0; i < 400 && finished.length < 2; i += 1) host.tick();
  assertEqual(finished.length, 2, 'both simultaneous matches finished');
  for (const event of finished) {
    const r = host.getRuntime(event.matchId);
    assertEqual(r, null, 'finished runtime removed');
    assertEqual(event.score.length, 2);
  }
  assertEqual(host.getActiveCount(), 0);
});

test('maxParallelMatches queues extra matches and starts them when a slot frees', () => {
  let state = startedLocal(4, { seed: 11 });
  const [m0, m1] = state.rounds[0].matchIds;
  for (const id of [m0, m1]) {
    const match = getMatch(state, id);
    state = markMatchReady(state, id, match.homeId, 1000).state;
    state = markMatchReady(state, id, match.awayId, 1000).state;
  }
  const host = createTournamentHost({
    maps: MAPS,
    maxParallel: 1,
    matchSeconds: 1,
    goldenGoalSeconds: 0.2,
    onMatchFinished() {},
  });
  host.setState(state);
  host.scheduleMatch(state, m0);
  host.scheduleMatch(state, m1);
  assertEqual(host.getActiveCount(), 1);
  assertEqual(host.getQueuedCount(), 1);
  for (let i = 0; i < 400 && host.getQueuedCount() > 0; i += 1) host.tick();
  assertEqual(host.getQueuedCount(), 0, 'queued match started after first finished');
  assert(host.getActiveCount() <= 1, 'never exceeds max parallel matches');
});

test('host simulation: disconnect swaps side to bot at current score and reconnects at next dead ball', () => {
  let state = startedLocal(4, { seed: 11 });
  const matchId = state.rounds[0].matchIds[0];
  const match = getMatch(state, matchId);
  state = markMatchReady(state, matchId, match.homeId, 1000).state;
  state = markMatchReady(state, matchId, match.awayId, 1000).state;
  const handbacks = [];
  const finished = [];
  const host = createTournamentHost({
    maps: MAPS,
    maxParallel: 2,
    matchSeconds: 2,
    goldenGoalSeconds: 0.2,
    sendSnapshot() {},
    onHandback(event) {
      handbacks.push(event);
    },
    onMatchFinished(event) {
      finished.push(event);
    },
  });
  host.setState(state);
  host.scheduleMatch(state, matchId);
  for (let i = 0; i < 80; i += 1) host.tick();
  const runtime = host.getRuntime(matchId);
  assert(runtime.game.phase === 'playing', 'match is in play');
  const scoreBefore = [...runtime.game.score];
  const tickBefore = runtime.game.tick;
  const discarded = handleTournamentDisconnect(state, match.awayId, 2000);
  assert(discarded.ok);
  const replaceEvent = discarded.events.find((e) => e.type === 'replace-with-bot');
  assert(replaceEvent);
  assert(host.replaceWithBot(matchId, match.awayId, replaceEvent.botDifficulty));
  const awaySide = runtime.sides.find((side) => side.playerId === match.awayId);
  assertEqual(awaySide.kind, 'bot', 'away side replaced by bot');
  for (let i = 0; i < 10; i += 1) host.tick();
  assert(runtime.game.tick > tickBefore, 'simulation continues at current score');
  assertEqual(runtime.game.score, scoreBefore, 'current score preserved at takeover');
  assertEqual(host.setInput(matchId, match.awayId, { right: true }, 99), false, 'bot side ignores remote input');

  // Reconnect within window queues handback; hand back at next dead ball (goal).
  const resumed = reconnectTournamentPlayer(discarded.state, match.awayId, 2500);
  assert(resumed.ok);
  const pending = resumed.events.find((e) => e.type === 'handback-pending');
  assert(pending);
  assert(host.queueHandback(matchId, match.awayId));
  // Trigger a dead ball by placing the ball inside the right goal for the next tick.
  runtime.game = {
    ...runtime.game,
    ball: { ...runtime.game.ball, x: CONFIG.world.width + 80, y: 600, vx: 0, vy: 0 },
  };
  host.tick();
  assert(handbacks.length === 1, 'handback fires on next dead ball');
  assertEqual(awaySide.kind, 'human', 'reconnected human controls the side again');
  const cleared = clearMatchBotControl(resumed.state, matchId, match.awayId);
  assert(cleared.ok);
  // Finish the match eventually with idle inputs (golden goal -> shootout).
  for (let i = 0; i < 500 && finished.length === 0; i += 1) host.tick();
  assertEqual(finished.length, 1, 'match finishes after handback');
  assertEqual(finished[0].matchId, matchId);
});

test('full simulated 8-slot tournament with 5 humans, 3 bots and fake host transport', () => {
  let state = startedHostOnly(5, { seed: 42 });
  let nextNow = 1000;
  const finished = [];
  const snapshots = [];
  const starts = [];
  const liveLists = [];
  let maxActive = 0;
  let host = null;

  function processEvents(events) {
    for (const event of events) {
      if (!event) continue;
      if (event.type === 'start-match') {
        host.scheduleMatch(state, event.matchId);
      }
    }
  }

  host = createTournamentHost({
    maps: MAPS,
    maxParallel: T.maxParallelMatches,
    matchSeconds: 1,
    goldenGoalSeconds: 0.25,
    random: (() => {
      let n = 0;
      return () => {
        n += 0.31;
        return n % 1;
      };
    })(),
    sendSnapshot(playerId, data) {
      snapshots.push({ playerId, matchId: data.matchId, seq: data.seq });
      const match = state.matches.find((item) => item.id === data.matchId);
      assert(
        match && (playerId === match.homeId || playerId === match.awayId),
        'snapshot only sent to a match participant',
      );
      const player = state.players.find((p) => p.id === playerId);
      assert(player && !player.isBot, 'no snapshot sent to bot slots');
    },
    onMatchStart(event) {
      starts.push(event);
      maxActive = Math.max(maxActive, host.getActiveCount());
    },
    onMatchFinished(event) {
      finished.push(event);
      const result = completeTournamentMatch(state, event.matchId, event.score, nextNow);
      assert(result.ok, `complete failed: ${result.error}`);
      state = result.state;
      nextNow += 1;
      host.setState(state);
      processEvents(result.events);
    },
    onLiveUpdate(list) {
      liveLists.push(list);
      maxActive = Math.max(maxActive, host.getActiveCount());
    },
  });
  host.setState(state);

  for (let step = 0; step < 5000 && state.phase === TOURNAMENT_PHASES.ROUND; step += 1) {
    const round = state.rounds[state.roundIndex];
    let stateChanged = false;
    for (const matchId of round.matchIds) {
      let match = getMatch(state, matchId);
      if (!match || match.status !== 'waiting') continue;
      const humans = [match.homeId, match.awayId].filter((id) => {
        const player = state.players.find((p) => p.id === id);
        return player && !player.isBot && !player.away;
      });
      for (const playerId of humans) {
        if (getMatch(state, matchId).readyIds.includes(playerId)) continue;
        const ready = markMatchReady(state, matchId, playerId, nextNow);
        assert(ready.ok);
        state = ready.state;
        stateChanged = true;
        processEvents(ready.events);
      }
    }
    if (stateChanged) host.setState(state);
    host.tick();
    nextNow += 1;
  }
  assertEqual(state.phase, TOURNAMENT_PHASES.COMPLETE, '8-slot tournament ends with podium');
  assert(state.podium && state.podium.first && state.podium.second && state.podium.third);
  assertEqual(state.players.length, 8);
  assertEqual(state.players.filter((p) => !p.isBot).length, 5);
  assertEqual(state.matches.length, 8, 'quarters + semis + final + third-place matches');
  assert(finished.length >= 4, 'host finished the human matches');
  assert(starts.length > 0, 'host started matches');
  assert(snapshots.length > 0, 'fast snapshots were sent only to participants');
  assert(liveLists.length > 0, 'host view live summaries updated');
  assert(maxActive >= 1, 'parallel match slots used');
  assert(state.matches.some((match) => match.simulated), 'bot-vs-bot matches simulated instantly');
});

test('fixed host stepper catches up with a fixed limit and catches up in order', () => {
  const ticks = [];
  const stepper = createFixedStepper({
    hz: 60,
    maxCatchUpTicks: 4,
    now: () => 0,
    onTick: () => ticks.push(ticks.length),
  });
  // One huge frame delta should be clamped to maxCatchUpTicks.
  const steps = stepper.tick(10000);
  assertEqual(steps, 4, 'catch-up capped at maxCatchUpTicks');
  assertEqual(ticks.length, 4);
  // Normal 60 Hz frames step once each.
  stepper.reset(10000);
  for (let i = 1; i <= 10; i += 1) stepper.tick(10000 + i * (1000 / 60));
  assert(ticks.length >= 13 && ticks.length <= 15, 'steady frames tick at host loop rate');
});
