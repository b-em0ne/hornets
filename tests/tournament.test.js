import { CONFIG } from '../src/config.js';
import {
  TOURNAMENT_PHASES,
  advanceTournament,
  botPlayers,
  botsForHumans,
  canStartTournament,
  cancelTournament,
  clearMatchBotControl,
  completeTournamentMatch,
  createTournamentRoom,
  expireTournamentDisconnects,
  getTournamentLobbyInfo,
  handleTournamentDisconnect,
  joinTournamentRoom,
  leaveTournamentRoom,
  markMatchReady,
  readyHumanCount,
  reconnectTournamentPlayer,
  recordTournamentLiveScore,
  reportMatchResult,
  resolveTournamentMapEntry,
  setMatchRendezvous,
  setTournamentBotDifficulty,
  setTournamentHead,
  setTournamentMatchSeconds,
  setTournamentReady,
  simulatePenaltyShootout,
  slotsForHumans,
  startTournament,
} from '../src/tournament.js';
import { createTournamentNet } from '../src/tournament-net.js';
import { test, assert, assertEqual } from './harness.js';

const T = CONFIG.tournament;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test('tournament slots: 4 or 8 teams fit the humans and fill the rest with bots', () => {
  assertEqual(T.slotSizes, [4, 8], 'configured slot sizes');
  assertEqual(T.maxPlayers, 8, 'max humans');
  assertEqual(T.minHumans, 2, 'min humans');
  assertEqual(
    Array.from({ length: 8 }, (_, index) => slotsForHumans(index + 1)),
    [4, 4, 4, 4, 8, 8, 8, 8],
    'slot count for 1-8 humans',
  );
  assertEqual(
    Array.from({ length: 8 }, (_, index) => botsForHumans(index + 1)),
    [3, 2, 1, 0, 3, 2, 1, 0],
    'bot count for 1-8 humans',
  );
  assert(slotsForHumans(2) === 4, '2 humans -> 4 slots');
  assert(slotsForHumans(3) === 4, '3 humans -> 4 slots (1 bot)');
  assert(slotsForHumans(5) === 8, '5 humans -> 8 slots (3 bots)');
  const maps = [{ id: 'classic' }, { id: 'center' }];
  assertEqual(resolveTournamentMapEntry('center', maps).id, 'center');
  assertEqual(resolveTournamentMapEntry('unknown-id', maps).id, 'classic');
  assertEqual(resolveTournamentMapEntry(undefined, []).id, 'classic');
});

test('tournament room starts as a serialisable lobby owned by the host', () => {
  const room = createTournamentRoom({
    code: 'ABCDE',
    hostId: 'token-host',
    hostHead: 'metin',
    botDifficulty: 'hard',
    seed: 123,
  });
  assertEqual(room.version, T.stateVersion);
  assertEqual(room.phase, TOURNAMENT_PHASES.LOBBY);
  assertEqual(room.code, 'ABCDE');
  assertEqual(room.hostId, 'token-host');
  assertEqual(room.settings.botDifficulty, 'hard');
  assertEqual(room.settings.matchSeconds, T.tournamentMatchSeconds);
  assertEqual(room.players.length, 1);
  const host = room.players[0];
  assertEqual(host.id, 'token-host');
  assertEqual(host.name, 'metin', 'default display name is the character id');
  assertEqual(host.head, 'metin');
  assert(host.isHost && !host.isBot && !host.ready, 'host starts unready');
  assertEqual(JSON.parse(JSON.stringify(room)), room, 'room must round-trip JSON');
  assertEqual(botPlayers(room).length, 0);
  const info = getTournamentLobbyInfo(room);
  assertEqual(info.slots, 4);
  assertEqual(info.botCount, 3);
  assert(!info.canStart, 'one human cannot start');
});

test('joining, ready, head and bot-difficulty lobby rules', () => {
  const original = createTournamentRoom({ code: 'ABCDE', hostId: 'h', hostHead: 'metin' });
  let room = original;
  let result = joinTournamentRoom(room, { id: 'g1', head: 'emre' });
  assert(result.ok);
  assertEqual(original.revision, 0, 'inputs must not mutate');
  assertEqual(getTournamentLobbyInfo(original).humans, 1, 'input list must not mutate');
  room = result.state;
  assertEqual(room.players.map((player) => player.name), ['metin', 'emre']);
  assertEqual(room.players[1].head, 'emre');
  assertEqual(joinTournamentRoom(room, { id: 'g1', head: 'emre' }).error, 'duplicate');
  const named = joinTournamentRoom(room, { id: 'named', head: 'metin', name: 'Emre' });
  assert(named.ok);
  assertEqual(named.state.players[2].name, 'Emre', 'display name can override the head id');
  room = leaveTournamentRoom(named.state, 'named').state;

  // Character names identify players after someone leaves.
  let third = joinTournamentRoom(room, { id: 'g2', head: 'abbas' });
  assert(third.ok);
  room = third.state;
  assertEqual(room.players[2].name, 'abbas');
  room = leaveTournamentRoom(room, 'g1').state;
  assertEqual(room.players.map((player) => player.name), ['metin', 'abbas']);
  third = joinTournamentRoom(room, { id: 'g3', head: 'caner' });
  assert(third.ok);
  room = third.state;
  assertEqual(room.players[2].name, 'caner');

  const revision = room.revision;
  room = setTournamentHead(room, 'g3', 'burak').state;
  assertEqual(room.players[2].head, 'burak');
  assertEqual(room.players[2].name, 'burak', 'head change updates display name');
  assert(room.revision > revision, 'change must bump revision');
  room = setTournamentReady(room, 'g3', true).state;
  assertEqual(readyHumanCount(room), 1);
  assert(!canStartTournament(room), 'one ready human is not enough');
  assertEqual(setTournamentReady(room, 'ghost', true).error, 'not-found');

  room = setTournamentReady(room, 'h', true).state;
  assertEqual(readyHumanCount(room), 2);
  assert(canStartTournament(room), 'two ready humans can start');

  assertEqual(setTournamentBotDifficulty(room, 'g3', 'expert').error, 'host-only');
  assertEqual(setTournamentBotDifficulty(room, 'h', 'invalid').error, 'invalid');
  room = setTournamentBotDifficulty(room, 'h', 'expert').state;
  assertEqual(room.settings.botDifficulty, 'expert');
  assertEqual(setTournamentBotDifficulty(room, 'h', 'mixed').state.settings.botDifficulty, 'mixed');

  // Host chooses tournament match length (40/60/90); guests cannot change it.
  assertEqual(setTournamentMatchSeconds(room, 'g3', 60).error, 'host-only');
  assertEqual(setTournamentMatchSeconds(room, 'h', 12).error, 'invalid');
  const timed = setTournamentMatchSeconds(room, 'h', 60);
  assert(timed.ok);
  assertEqual(timed.state.settings.matchSeconds, 60);
  room = timed.state;

  // Host leaving cancels; guest leaving removes the lobby entry.
  const hostLeave = leaveTournamentRoom(room, 'h');
  assert(hostLeave.ok);
  assertEqual(hostLeave.state.phase, TOURNAMENT_PHASES.CANCELLED);
  assertEqual(hostLeave.state.cancelReason, 'host_left');
  const guestLeave = leaveTournamentRoom(room, 'g3');
  assert(guestLeave.ok);
  assert(!guestLeave.state.players.some((player) => player.id === 'g3'));
});

test('lobby rejects joins when started or full', () => {
  let room = createTournamentRoom({ code: 'ABCDE', hostId: 'h' });
  for (let index = 1; index < T.maxPlayers; index += 1) {
    const joined = joinTournamentRoom(room, { id: `p${index}`, head: 'metin' });
    assert(joined.ok, `player ${index} should fit`);
    room = joined.state;
  }
  assertEqual(room.players.length, T.maxPlayers);
  assertEqual(joinTournamentRoom(room, { id: 'extra', head: 'metin' }).error, 'full');

  const started = { ...room, phase: TOURNAMENT_PHASES.ROUND };
  assertEqual(joinTournamentRoom(started, { id: 'late', head: 'metin' }).error, 'started');
  assertEqual(leaveTournamentRoom(started, 'p1').error, 'started');
  assertEqual(setTournamentReady(started, 'h', true).error, 'started');
});

// ------------------------------------------------------------ fake PeerJS bus
class FakeConn {
  constructor(owner, peerId) {
    this.owner = owner;
    this.peer = peerId;
    this.handlers = {};
    this.open = false;
    this.closed = false;
    this.remote = null;
  }
  on(event, callback) {
    (this.handlers[event] ||= []).push(callback);
    return this;
  }
  emit(event, ...args) {
    for (const callback of [...(this.handlers[event] || [])]) callback(...args);
  }
  send(data) {
    if (this.closed || !this.open) throw new Error('connection is not open');
    const remote = this.remote;
    const copy = JSON.parse(JSON.stringify(data));
    queueMicrotask(() => {
      if (remote && !remote.closed) remote.emit('data', copy);
    });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    const local = this;
    const remote = this.remote;
    queueMicrotask(() => {
      local.emit('close');
      if (remote && !remote.closed) {
        remote.closed = true;
        remote.open = false;
        remote.emit('close');
      }
    });
  }
}

class FakePeer {
  constructor(bus, id) {
    this.bus = bus;
    this.handlers = {};
    this.destroyed = false;
    this.connections = new Set();
    if (id && bus.peers.has(id)) {
      this.id = id;
      queueMicrotask(() => {
        if (!this.destroyed) this.emit('error', { type: 'unavailable-id' });
      });
      return;
    }
    this.id = id || `peer-${(bus.nextId += 1)}`;
    bus.peers.set(this.id, this);
    queueMicrotask(() => {
      if (!this.destroyed) this.emit('open');
    });
  }
  on(event, callback) {
    (this.handlers[event] ||= []).push(callback);
    return this;
  }
  emit(event, ...args) {
    for (const callback of [...(this.handlers[event] || [])]) callback(...args);
  }
  connect(targetId) {
    const conn = new FakeConn(this, targetId);
    this.connections.add(conn);
    const target = this.bus.peers.get(targetId);
    if (!target) {
      queueMicrotask(() => this.emit('error', { type: 'peer-unavailable' }));
      return conn;
    }
    const remote = new FakeConn(target, this.id);
    conn.remote = remote;
    remote.remote = conn;
    target.connections.add(remote);
    queueMicrotask(() => {
      if (target.destroyed || this.destroyed) return;
      target.emit('connection', remote);
      conn.open = true;
      remote.open = true;
      conn.emit('open');
      remote.emit('open');
    });
    return conn;
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.bus.peers.get(this.id) === this) this.bus.peers.delete(this.id);
    for (const connection of [...this.connections]) connection.close();
    this.connections.clear();
  }
}

function fakeBus() {
  const bus = { peers: new Map(), nextId: 0 };
  bus.peerFactory = (id) => new FakePeer(bus, id);
  return bus;
}

function makeSide(bus, label, options = {}) {
  const side = {
    label,
    states: [],
    errors: [],
    closed: [],
    notices: [],
    disconnects: [],
    fastMessages: [],
    hostFastMessages: [],
    playerPings: [],
    pings: [],
  };
  side.net = createTournamentNet({
    peerFactory: bus.peerFactory,
    generateCode: options.generateCode,
    protocolVersion: options.protocolVersion,
    handlers: {
      onState(state, localId) {
        side.states.push({ state, localId });
      },
      onError(message, reason) {
        side.errors.push({ message, reason });
      },
      onClosed(message, reason) {
        side.closed.push({ message, reason });
      },
      onNotice(message, reason) {
        side.notices.push({ message, reason });
      },
      onPlayerDisconnect(playerId) {
        side.disconnects.push(playerId);
        if (typeof options.onPlayerDisconnect === 'function') {
          options.onPlayerDisconnect(playerId);
        }
      },
      onClientMessage(playerId, data) {
        if (typeof options.onClientMessage === 'function') {
          options.onClientMessage(playerId, data);
        }
      },
      onFastMessage(playerId, data) {
        side.fastMessages.push({ playerId, data });
        if (typeof options.onFastMessage === 'function') {
          options.onFastMessage(playerId, data);
        }
      },
      onHostFastMessage(data) {
        side.hostFastMessages.push(data);
        if (typeof options.onHostFastMessage === 'function') {
          options.onHostFastMessage(data);
        }
      },
      onPlayerPing(playerId, ping) {
        side.playerPings.push({ playerId, ping });
      },
      onPing(ping) {
        side.pings.push(ping);
      },
      onPlayerReconnected(playerId, events) {
        if (typeof options.onPlayerReconnected === 'function') {
          options.onPlayerReconnected(playerId, events);
        }
      },
    },
  });
  side.latest = () => side.states[side.states.length - 1];
  return side;
}

test('host/client lobby connects through star transport, syncs ready/head/difficulty and leave', async () => {
  const bus = fakeBus();
  const host = makeSide(bus, 'host', { generateCode: () => 'ABCDE' });
  host.net.hostRoom({ token: 'host-token', head: 'metin', seed: 7 });
  await flush();
  assertEqual(host.net.getCode(), 'ABCDE');
  assert(host.latest(), 'host should receive initial lobby state');
  assertEqual(host.latest().state.players.length, 1);

  const guest = makeSide(bus, 'guest');
  guest.net.joinRoom({ code: 'abcde', token: 'guest-1', head: 'emre', name: 'Emre' });
  await flush();
  assert(guest.latest(), 'guest should receive welcome state');
  assertEqual(guest.latest().localId, 'guest-1');
  assertEqual(guest.latest().state.code, 'ABCDE');
  assertEqual(guest.latest().state.players.map((player) => player.head), ['metin', 'emre']);
  assertEqual(
    guest.latest().state.players.map((player) => player.name),
    ['metin', 'Emre'],
    'players show character names, not Oyuncu 1/2',
  );
  assertEqual(host.latest().state.players.length, 2, 'host state includes joined guest');

  guest.net.setReady(true);
  await flush();
  assertEqual(guest.latest().state.players[1].ready, true, 'guest sees own ready');
  assertEqual(host.latest().state.players[1].ready, true, 'host sees guest ready');

  guest.net.setHead('abbas');
  await flush();
  assertEqual(host.latest().state.players[1].head, 'abbas');

  host.net.setBotDifficulty('hard');
  await flush();
  assertEqual(guest.latest().state.settings.botDifficulty, 'hard');

  host.net.setMatchSeconds(60);
  await flush();
  assertEqual(host.latest().state.settings.matchSeconds, 60);
  assertEqual(guest.latest().state.settings.matchSeconds, 60);

  host.net.setReady(true);
  await flush();
  assertEqual(host.latest().state.players[0].ready, true);
  assert(canStartTournament(host.latest().state), 'two ready humans can start');

  guest.net.leave();
  await flush();
  assertEqual(host.latest().state.players.length, 1, 'leaving guest removed from lobby');
  assertEqual(host.latest().state.players[0].id, 'host-token');
});

test('separate fast channel carries inputs and snapshots; reliable stays for room events', async () => {
  const bus = fakeBus();
  const host = makeSide(bus, 'host', { generateCode: () => 'ABCDE' });
  host.net.hostRoom({ token: 'host-token', head: 'metin', seed: 1 });
  await flush();
  const guest = makeSide(bus, 'guest');
  guest.net.joinRoom({ code: 'ABCDE', token: 'guest-1', head: 'emre' });
  await flush();
  await flush();
  const input = { left: true, right: false, jump: false, kick: false, fireShot: false };
  assert(guest.net.sendFast({ t: 'input', matchId: 'm0', seq: 1, input }), 'fast send works');
  await flush();
  assertEqual(host.fastMessages.length, 1, 'host receives fast input message');
  assertEqual(host.fastMessages[0].playerId, 'guest-1');
  assertEqual(host.fastMessages[0].data.matchId, 'm0');
  assert(host.net.sendFastToPlayer('guest-1', { t: 'snap', matchId: 'm0', seq: 1, state: { tick: 1 } }));
  await flush();
  assertEqual(guest.hostFastMessages.length, 1, 'guest receives fast snapshot');
  assertEqual(guest.hostFastMessages[0].matchId, 'm0');
  assertEqual(guest.hostFastMessages[0].state.tick, 1);
  // Emoji reactions use the same fast channel in both directions.
  guest.net.sendFast({ t: 'emoji', matchId: 'm0', index: 1 });
  await flush();
  assertEqual(host.fastMessages[host.fastMessages.length - 1].data.t, 'emoji');
  assertEqual(host.fastMessages[host.fastMessages.length - 1].data.index, 1);
  host.net.sendFastToPlayer('guest-1', { t: 'emoji', matchId: 'm0', index: 2 });
  await flush();
  assertEqual(guest.hostFastMessages[guest.hostFastMessages.length - 1].t, 'emoji');
  assertEqual(guest.hostFastMessages[guest.hostFastMessages.length - 1].index, 2);
  // Reliable room state remains separate from the fast channel.
  const fastCount = host.fastMessages.length;
  host.net.setMatchSeconds(60);
  await flush();
  assertEqual(host.fastMessages.length, fastCount, 'reliable events do not use fast channel');
});

test('duplicate join, full room, version mismatch and wrong code are rejected', async () => {
  const bus = fakeBus();
  const host = makeSide(bus, 'host', { generateCode: () => 'ABCDE' });
  host.net.hostRoom({ token: 'host-token', head: 'metin', seed: 1 });
  await flush();

  const first = makeSide(bus, 'first');
  first.net.joinRoom({ code: 'ABCDE', token: 'same-token', head: 'emre' });
  await flush();
  assertEqual(host.latest().state.players.length, 2);

  const duplicate = makeSide(bus, 'duplicate');
  duplicate.net.joinRoom({ code: 'ABCDE', token: 'same-token', head: 'burak' });
  await flush();
  assertEqual(duplicate.errors[duplicate.errors.length - 1].reason, 'duplicate');
  assert(dedupePlayers(host.latest().state.players) === 2, 'duplicate must not add a player');

  const oldVersion = makeSide(bus, 'old', { protocolVersion: 999 });
  oldVersion.net.joinRoom({ code: 'ABCDE', token: 'old-token', head: 'caner' });
  await flush();
  assertEqual(oldVersion.errors[oldVersion.errors.length - 1].reason, 'version');
  assertEqual(host.latest().state.players.length, 2, 'version mismatch must not add a player');

  const wrong = makeSide(bus, 'wrong');
  wrong.net.joinRoom({ code: 'ZZZZZ', token: 'wrong-token', head: 'emre' });
  await flush();
  assertEqual(wrong.errors[wrong.errors.length - 1].reason, 'peer-unavailable');

  const bad = makeSide(bus, 'bad');
  bad.net.joinRoom({ code: 'BAD', token: 'bad-token', head: 'emre' });
  assertEqual(bad.errors[bad.errors.length - 1].reason, 'invalid-code');

  // Fill the room to maxPlayers, then reject one more.
  for (let index = 2; index < T.maxPlayers; index += 1) {
    const side = makeSide(bus, `player-${index}`);
    side.net.joinRoom({ code: 'ABCDE', token: `token-${index}`, head: 'burak' });
    await flush();
  }
  assertEqual(host.latest().state.players.length, T.maxPlayers);
  const extra = makeSide(bus, 'extra');
  extra.net.joinRoom({ code: 'ABCDE', token: 'overflow', head: 'burak' });
  await flush();
  assertEqual(extra.errors[extra.errors.length - 1].reason, 'full');
  assertEqual(host.latest().state.players.length, T.maxPlayers);
});

test('host code collision retries and host leave notifies guests as cancelled', async () => {
  const bus = fakeBus();
  // Occupy the first code so the host must retry with the second.
  const squatter = new FakePeer(bus, `${T.roomPrefix}AAAAA`);
  squatter.destroy = function destroy() {
    this.destroyed = true;
    if (bus.peers.get(this.id) === this) bus.peers.delete(this.id);
  };
  const codes = ['AAAAA', 'BBBBB'];
  const host = makeSide(bus, 'host', { generateCode: () => codes.shift() });
  host.net.hostRoom({ token: 'host-token', head: 'metin', seed: 2 });
  await flush();
  await flush();
  assertEqual(host.net.getCode(), 'BBBBB', 'collision should retry a fresh code');

  const guest = makeSide(bus, 'guest');
  guest.net.joinRoom({ code: 'BBBBB', token: 'guest-1', head: 'emre' });
  await flush();
  assertEqual(guest.latest().state.players.length, 2);

  host.net.leave();
  await flush();
  assertEqual(guest.closed[guest.closed.length - 1].reason, 'cancelled');
});

function dedupePlayers(players) {
  return new Set(players.map((player) => player.id)).size;
}

// ---------------------------------------------------------- tournament logic
const TEST_HEADS = ['metin', 'emre', 'ramazan', 'mucahit', 'caner', 'korkut', 'omer', 'semih'];

function lobbyWithHumans(humanCount, { seed = 1, botDifficulty = 'mixed' } = {}) {
  let room = createTournamentRoom({
    code: 'ABCDE',
    hostId: 'h0',
    hostHead: TEST_HEADS[0],
    botDifficulty,
    seed,
  });
  for (let index = 1; index < humanCount; index += 1) {
    const joined = joinTournamentRoom(room, {
      id: `h${index}`,
      head: TEST_HEADS[index],
    });
    assert(joined.ok, `human ${index} join failed`);
    room = joined.state;
  }
  for (let index = 0; index < humanCount; index += 1) {
    const ready = setTournamentReady(room, `h${index}`, true);
    assert(ready.ok);
    room = ready.state;
  }
  return room;
}

function startedRoom(humanCount, options = {}) {
  const room = lobbyWithHumans(humanCount, options);
  const started = startTournament(room, 1000, { heads: TEST_HEADS });
  assert(started.ok, `start failed: ${started.error || ''}`);
  return started.state;
}

function getMatch(state, id) {
  return state.matches.find((match) => match.id === id);
}

function driveMatchToResult(state, matchId, score, now = 1100) {
  let next = state;
  let match = getMatch(next, matchId);
  const humans = [match.homeId, match.awayId].filter(
    (id) => !next.players.find((player) => player.id === id)?.isBot,
  );
  for (const playerId of humans) {
    if (!match.readyIds.includes(playerId)) {
      const ready = markMatchReady(next, matchId, playerId, now);
      assert(ready.ok, `ready failed: ${ready.error || ''}`);
      next = ready.state;
      match = getMatch(next, matchId);
    }
  }
  match = getMatch(next, matchId);
  assertEqual(match.status, 'live', `match ${matchId} should be live`);
  const completed = completeTournamentMatch(next, matchId, score, now);
  assert(completed.ok, `complete failed: ${completed.error || ''}`);
  return completed.state;
}

function driveTournamentToEnd(state, now = 1100) {
  let next = state;
  for (let guard = 0; guard < 80 && next.phase === TOURNAMENT_PHASES.ROUND; guard += 1) {
    const round = next.rounds[next.roundIndex];
    for (const matchId of round.matchIds) {
      const match = getMatch(next, matchId);
      if (!match || match.status === 'done') continue;
      // Deterministic but varied score, home just edges it; if both bots, the
      // host simulation already finished it.
      next = driveMatchToResult(next, matchId, [2, 1], now + guard);
    }
    if (next.phase === TOURNAMENT_PHASES.ROUND) {
      const advanced = advanceTournament(next, now + guard + 1);
      if (advanced.state !== next) next = advanced.state;
    }
  }
  return next;
}

test('tournament start fills bots, spreads bots across round 1 and is deterministic', () => {
  for (let humans = 2; humans <= 8; humans += 1) {
    const slots = slotsForHumans(humans);
    const expectedBots = slots - humans;
    for (const seed of [1, 2, 3, 17, 99, 2024]) {
      const a = startedRoom(humans, { seed });
      const b = startedRoom(humans, { seed });
      assertEqual(a.slots, slots, `seed ${seed} slots for ${humans} humans`);
      assertEqual(a.phase, TOURNAMENT_PHASES.ROUND);
      assertEqual(a.players.length, slots, 'roster size');
      const bots = botPlayers(a);
      assertEqual(bots.length, expectedBots, `bot count for ${humans} humans`);
      assertEqual(botPlayers(b), bots, 'same seed must pick the same bots');
      assert(a.players.filter((p) => !p.isBot).length === humans);
      assertEqual(
        a.players.map((p) => p.id).sort(),
        [
          ...Array.from({ length: humans }, (_, index) => `h${index}`),
          ...bots.map((p) => p.id),
        ].sort(),
        'humans and bots fill all slots',
      );
      const round0 = a.rounds[0];
      assertEqual(round0.matchIds.length, slots / 2);
      for (const id of round0.matchIds) {
        const match = getMatch(a, id);
        const homeBot = a.players.find((p) => p.id === match.homeId)?.isBot;
        const awayBot = a.players.find((p) => p.id === match.awayId)?.isBot;
        assert(!(homeBot && awayBot), `bot-vs-bot in round 1 (humans ${humans}, seed ${seed})`);
      }
      assertEqual(
        round0.matchIds.map((id) => getMatch(a, id)),
        round0.matchIds.map((id) => getMatch(b, id)),
        'same seed must seed an identical bracket and bot heads/difficulties',
      );
      assertEqual(a.rng, b.rng, 'rng state deterministic');
    }
  }
});

test('host match length setting carries into started tournament', () => {
  let room = lobbyWithHumans(2, { seed: 3 });
  room = setTournamentMatchSeconds(room, 'h0', 40).state;
  assertEqual(room.settings.matchSeconds, 40);
  const started = startTournament(room, 1000, { heads: TEST_HEADS }).state;
  assertEqual(started.settings.matchSeconds, 40, 'match duration survives tournament start');
  assertEqual(started.phase, TOURNAMENT_PHASES.ROUND);
});

test('bot difficulty fixed and mixed settings resolve per host choice', () => {
  for (const difficulty of ['easy', 'medium', 'hard', 'expert']) {
    const state = startedRoom(5, { botDifficulty: difficulty, seed: 4 });
    for (const bot of botPlayers(state)) {
      assertEqual(bot.difficulty, difficulty, `fixed ${difficulty} bot`);
    }
  }
  const seen = new Set();
  for (let seed = 1; seed <= 20; seed += 1) {
    const state = startedRoom(5, { botDifficulty: 'mixed', seed });
    for (const bot of botPlayers(state)) {
      assert(T.mixedBotPool.includes(bot.difficulty), 'mixed bot difficulty in pool');
      seen.add(bot.difficulty);
    }
  }
  assert(seen.size >= 2, 'mixed difficulty should mix bot tiers');
});

test('4-slot bracket runs semis, final and third place to a podium', () => {
  let state = startedRoom(2, { seed: 8 });
  assertEqual(state.slots, 4);
  assertEqual(state.rounds[0].matchIds.length, 2);
  for (const id of state.rounds[0].matchIds) {
    const match = getMatch(state, id);
    // Both first round matches are human vs bot with 2 humans, 4 slots.
    assert(!match.homeId.startsWith('h') || !match.awayId.startsWith('h'), 'human vs bot semi');
    state = driveMatchToResult(state, id, [3, 1], 1000);
  }
  assertEqual(state.roundIndex, 1, 'final round created after semis');
  const finalRound = state.rounds[1];
  assertEqual(finalRound.matchIds.length, 2);
  const finalId = finalRound.matchIds[0];
  const thirdId = finalRound.matchIds[1];
  assertEqual(getMatch(state, finalId).stage, 'final');
  assertEqual(getMatch(state, thirdId).stage, 'third');
  const semis = state.rounds[0].matchIds.map((id) => getMatch(state, id));
  assertEqual(
    [getMatch(state, finalId).homeId, getMatch(state, finalId).awayId],
    [semis[0].winnerId, semis[1].winnerId],
    'final pairs semi winners',
  );
  assertEqual(
    [getMatch(state, thirdId).homeId, getMatch(state, thirdId).awayId],
    [semis[0].loserId, semis[1].loserId],
    'third place pairs semi losers',
  );
  state = driveMatchToResult(state, finalId, [4, 2], 1100);
  assertEqual(state.phase, TOURNAMENT_PHASES.ROUND, 'podium waits for third place');
  state = driveMatchToResult(state, thirdId, [2, 0], 1200);
  assertEqual(state.phase, TOURNAMENT_PHASES.COMPLETE);
  const finalMatch = getMatch(state, finalId);
  const thirdMatch = getMatch(state, thirdId);
  assertEqual(state.podium.first, finalMatch.winnerId);
  assertEqual(state.podium.second, finalMatch.loserId);
  assertEqual(state.podium.third, thirdMatch.winnerId);
  assertEqual(
    new Set([state.podium.first, state.podium.second, state.podium.third]).size,
    3,
    'podium has three different players',
  );
  assertEqual(state.podium.fourth, thirdMatch.loserId);
});

test('8-slot bracket runs quarters, semis, final and third across many seeds', () => {
  for (let seed = 1; seed <= 30; seed += 1) {
    const humans = 5 + (seed % 4); // 5-8 humans -> 8 slots, 0-3 bots
    let state = startedRoom(humans, { seed });
    assertEqual(state.slots, 8);
    assertEqual(state.rounds[0].matchIds.length, 4, 'quarter-final count');
    state = driveTournamentToEnd(state, 2000 + seed);
    assertEqual(state.phase, TOURNAMENT_PHASES.COMPLETE, `seed ${seed} should complete`);
    const { first, second, third, fourth } = state.podium;
    assert(first && second && third && fourth, 'valid podium');
    assertEqual(new Set([first, second, third, fourth]).size, 4, 'four distinct podium players');
    for (const id of [first, second, third, fourth]) {
      assert(state.players.some((player) => player.id === id), 'podium player exists');
    }
    const final = state.matches.find((match) => match.stage === 'final');
    const thirdPlace = state.matches.find((match) => match.stage === 'third');
    assertEqual(first, final.winnerId);
    assertEqual(second, final.loserId);
    assertEqual(third, thirdPlace.winnerId);
    assertEqual(fourth, thirdPlace.loserId);
    assertEqual(state.rounds.length, 3, 'quarters, semis and finals rounds created');
  }
});

test('ready lock and 20 second timeout start matches automatically', () => {
  let state = startedRoom(2, { seed: 3 });
  const matchId = state.rounds[0].matchIds[0];
  const before = getMatch(state, matchId);
  const humanId = [before.homeId, before.awayId].find((id) => id.startsWith('h'));
  assertEqual(before.status, 'waiting');
  // Before the deadline, no ready press -> still waiting.
  let advanced = advanceTournament(state, before.readyDeadline - 1);
  assertEqual(getMatch(advanced.state, matchId).status, 'waiting');
  // At the deadline the single human's bot match starts automatically.
  advanced = advanceTournament(state, before.readyDeadline);
  assertEqual(getMatch(advanced.state, matchId).status, 'live');
  assert(
    advanced.events.some((event) => event.type === 'start-match' && event.matchId === matchId),
    'timeout should emit start-match for the host simulation',
  );
});

test('host authority: both players ready starts one central match and completes it', () => {
  let state = startedRoom(4, { seed: 11, botDifficulty: 'medium' });
  assertEqual(botPlayers(state).length, 0, '4 humans fill 4 slots');
  const matchId = state.rounds[0].matchIds[0];
  const match = getMatch(state, matchId);
  const homeId = match.homeId;
  const awayId = match.awayId;
  assertEqual(match.status, 'waiting');
  // One ready is not enough.
  let ready = markMatchReady(state, matchId, homeId, 1100);
  assert(ready.ok);
  state = ready.state;
  assertEqual(getMatch(state, matchId).status, 'waiting');
  assertEqual(ready.events.length, 0);
  // Second ready starts the match immediately in the central host.
  ready = markMatchReady(state, matchId, awayId, 1100);
  assert(ready.ok);
  state = ready.state;
  assertEqual(getMatch(state, matchId).status, 'live');
  assert(
    ready.events.some((e) => e.type === 'start-match' && e.matchId === matchId),
    'both ready emits start-match once',
  );
  assertEqual(ready.events.filter((e) => e.type === 'start-match').length, 1);
  const completed = completeTournamentMatch(state, matchId, [3, 1], 1200);
  assert(completed.ok);
  const settled = getMatch(completed.state, matchId);
  assertEqual(settled.status, 'done');
  assertEqual(settled.score, [3, 1]);
  assertEqual(settled.winnerId, homeId);
  assertEqual(settled.loserId, awayId);
  // Host-owned result cannot be submitted by a player request anymore.
  assertEqual(completeTournamentMatch(completed.state, matchId, [0, 0], 1300).error, 'not-live');
});

test('knockout ties go to a seeded coin-flip penalty shootout', () => {
  let state = startedRoom(2, { seed: 5 });
  const matchId = state.rounds[0].matchIds[0];
  const match = getMatch(state, matchId);
  const humanId = [match.homeId, match.awayId].find((id) => id.startsWith('h'));
  const ready = markMatchReady(state, matchId, humanId, 1000);
  state = ready.state;
  assertEqual(getMatch(state, matchId).status, 'live');
  const tied = completeTournamentMatch(state, matchId, [2, 2], 1100);
  assert(tied.ok);
  const settled = getMatch(tied.state, matchId);
  assertEqual(settled.status, 'done');
  assertEqual(settled.score, [2, 2], 'regular score stays tied');
  assert(settled.penalty, 'penalty shootout recorded');
  assert(settled.penalty.homeKicks.length >= 5 && settled.penalty.awayKicks.length >= 5);
  assert(settled.penalty.homeScore !== settled.penalty.awayScore, 'shootout must decide');
  assertEqual(settled.penalty.text, `${settled.penalty.homeScore} - ${settled.penalty.awayScore}`);
  assertEqual(settled.winnerId, settled.penalty.winnerId);
  assert(settled.loserId !== settled.winnerId);

  const a = simulatePenaltyShootout('a', 'b', 0x12345678);
  const b = simulatePenaltyShootout('a', 'b', 0x12345678);
  assertEqual(a, b, 'penalty shootout deterministic from seed');
  assert(a.homeScore !== a.awayScore, 'shootout always has a winner');
});

test('bot-vs-bot matches are simulated by the host from tier strength', () => {
  // 5 humans + 3 bots can produce a bot-vs-bot later round; direct simulation
  // is exercised by driving a full 8-slot tournament where bots can meet.
  let sawSimulated = false;
  for (let seed = 1; seed <= 60 && !sawSimulated; seed += 1) {
    const state = driveTournamentToEnd(startedRoom(5, { seed, botDifficulty: 'mixed' }), 3000);
    sawSimulated = state.matches.some((match) => match.simulated);
  }
  assert(sawSimulated, 'a bot-vs-bot match should occur in some seed');
});

// ------------------------------------------------- disconnects and reconnects
test('disconnect during human vs human keeps score for the remaining player via bot takeover', () => {
  let state = startedRoom(4, { seed: 11, botDifficulty: 'medium' });
  const matchId = state.rounds[0].matchIds[0];
  const match = getMatch(state, matchId);
  const homeId = match.homeId;
  const awayId = match.awayId;
  state = markMatchReady(state, matchId, homeId, 1000).state;
  state = markMatchReady(state, matchId, awayId, 1000).state;
  assertEqual(getMatch(state, matchId).status, 'live');

  const disconnected = handleTournamentDisconnect(state, awayId, 2000);
  assert(disconnected.ok);
  const awayPlayer = disconnected.state.players.find((player) => player.id === awayId);
  assertEqual(awayPlayer.connected, false);
  assertEqual(awayPlayer.away, true);
  assertEqual(awayPlayer.awayUntil, 2000 + T.reconnectWindowMs);
  assert(T.botDifficulties.includes(awayPlayer.botDifficulty), 'away bot difficulty chosen');
  const taken = getMatch(disconnected.state, matchId);
  assertEqual(taken.status, 'live', 'match continues with a bot for the away side at the same score');
  assert(taken.botControlledIds.includes(awayId), 'away player marked bot-controlled');
  assert(
    disconnected.events.some(
      (event) =>
        event.type === 'replace-with-bot' &&
        event.matchId === matchId &&
        event.playerId === awayId,
    ),
    'host simulation is told to replace the away side with a bot',
  );
  // The central host eventually completes the match at the current state.
  const completed = completeTournamentMatch(disconnected.state, matchId, [4, 1], 2100);
  assert(completed.ok, `complete failed: ${completed.error || ''}`);
  const settled = getMatch(completed.state, matchId);
  assertEqual(settled.status, 'done');
  assertEqual(settled.score, [4, 1]);
  assertEqual(settled.winnerId, homeId);
});

test('reconnect during a bot-taken live match signals handback pending', () => {
  let state = startedRoom(4, { seed: 11 });
  const matchId = state.rounds[0].matchIds[1];
  const match = getMatch(state, matchId);
  state = markMatchReady(state, matchId, match.homeId, 1000).state;
  state = markMatchReady(state, matchId, match.awayId, 1000).state;
  assertEqual(getMatch(state, matchId).status, 'live');
  const disc = handleTournamentDisconnect(state, match.awayId, 2000);
  assert(disc.ok);
  assertEqual(disc.events[0].type, 'replace-with-bot');
  const back = reconnectTournamentPlayer(disc.state, match.awayId, 5000);
  assert(back.ok);
  assert(
    back.events.some(
      (event) => event.type === 'handback-pending' && event.matchId === matchId,
    ),
    'live bot-controlled match queues control handback at next dead ball',
  );
  assert(getMatch(back.state, matchId).botControlledIds.includes(match.awayId));
  const cleared = clearMatchBotControl(back.state, matchId, match.awayId);
  assert(cleared.ok);
  assert(!getMatch(cleared.state, matchId).botControlledIds.includes(match.awayId));
});

test('disconnect in a waiting match turns it into the remaining human vs bot', () => {
  let state = startedRoom(4, { seed: 11 });
  const matchId = state.rounds[0].matchIds[0];
  const match = getMatch(state, matchId);
  const away = handleTournamentDisconnect(state, match.awayId, 2000);
  assert(away.ok, `disconnect failed: ${away.error || ''}`);
  state = away.state;
  const ready = markMatchReady(state, matchId, match.homeId, 2100);
  assert(ready.ok);
  state = ready.state;
  const updated = getMatch(state, matchId);
  assertEqual(updated.status, 'live');
  assert(
    ready.events.some(
      (event) => event.type === 'start-match' && event.matchId === matchId,
    ),
    'remaining human match starts in the central host with a bot opponent',
  );
});

test('disconnect in a live human vs bot match hands the side to a bot at the current score', () => {
  let state = startedRoom(2, { seed: 5 });
  const matchId = state.rounds[0].matchIds[0];
  let match = getMatch(state, matchId);
  const humanId = [match.homeId, match.awayId].find((id) => id.startsWith('h'));
  state = markMatchReady(state, matchId, humanId, 1000).state;
  assertEqual(getMatch(state, matchId).status, 'live');
  const disconnected = handleTournamentDisconnect(state, humanId, 2000);
  assert(disconnected.ok);
  const taken = getMatch(disconnected.state, matchId);
  assertEqual(taken.status, 'live', 'host simulation keeps playing with bot control');
  assert(taken.botControlledIds.includes(humanId));
  assert(
    disconnected.events.some(
      (event) =>
        event.type === 'replace-with-bot' &&
        event.matchId === matchId &&
        event.playerId === humanId,
    ),
    'host simulation replaces the human with a bot on the current game state',
  );
  const awayPlayer = disconnected.state.players.find((player) => player.id === humanId);
  assertEqual(awayPlayer.away, true);
  const finished = completeTournamentMatch(disconnected.state, matchId, [3, 2], 3000);
  assert(finished.ok);
  assertEqual(getMatch(finished.state, matchId).status, 'done');
});

test('between-match disconnect keeps the player away; reconnect window and expiry work', () => {
  let state = startedRoom(2, { seed: 5 });
  const firstId = state.rounds[0].matchIds[0];
  const firstMatch = getMatch(state, firstId);
  const humanId = [firstMatch.homeId, firstMatch.awayId].find((id) => id.startsWith('h'));
  state = driveMatchToResult(state, firstId, [2, 0], 1000);
  assertEqual(getMatch(state, firstId).status, 'done');
  assertEqual(state.phase, TOURNAMENT_PHASES.ROUND, 'other semi still pending');
  const away = handleTournamentDisconnect(state, humanId, 5000);
  assert(away.ok);
  state = away.state;
  const player = state.players.find((row) => row.id === humanId);
  assertEqual(player.away, true);
  assertEqual(player.awayUntil, 5000 + T.reconnectWindowMs);
  assertEqual(player.connected, false);

  // Reconnect within 30s clears away and restores control for the next match.
  const within = reconnectTournamentPlayer(state, humanId, 5000 + T.reconnectWindowMs - 1);
  assert(within.ok, `reconnect failed: ${within.error || ''}`);
  const resumed = within.state.players.find((row) => row.id === humanId);
  assertEqual(resumed.away, false);
  assertEqual(resumed.connected, true);
  assert(within.events.some((event) => event.type === 'reconnected'));
  assertEqual(reconnectTournamentPlayer(within.state, humanId, 6000).error, 'already-connected');

  // Disconnect again, let the window expire: reconnect is refused and bot stays.
  const awayAgain = handleTournamentDisconnect(within.state, humanId, 10000);
  state = awayAgain.state;
  const reconnectAt = 10000 + T.reconnectWindowMs + 1;
  const expired = expireTournamentDisconnects(state, reconnectAt);
  const expiredPlayer = expired.state.players.find((row) => row.id === humanId);
  assertEqual(expiredPlayer.reconnectExpired, true);
  assertEqual(expiredPlayer.away, true);
  assertEqual(reconnectTournamentPlayer(expired.state, humanId, reconnectAt + 1).error, 'expired');
  assertEqual(reconnectTournamentPlayer(state, humanId, reconnectAt).error, 'expired');
});

test('reconnected player is active again for newly started matches after a live takeover', () => {
  let state = startedRoom(4, { seed: 11 });
  const matchId = state.rounds[0].matchIds[0];
  const match = getMatch(state, matchId);
  state = markMatchReady(state, matchId, match.homeId, 1000).state;
  state = markMatchReady(state, matchId, match.awayId, 1000).state;
  const disc = handleTournamentDisconnect(state, match.awayId, 2000);
  state = disc.state;
  const resumed = reconnectTournamentPlayer(state, match.awayId, 5000);
  assert(resumed.ok);
  const back = resumed.state.players.find((row) => row.id === match.awayId);
  assertEqual(back.away, false);
  // The live match that the bot already took over still excludes them, but a
  // new match would include them as active.
  assert(getMatch(resumed.state, matchId).botControlledIds.includes(match.awayId));
  assertEqual(cancelTournament(resumed.state, 'host_left').state.phase, TOURNAMENT_PHASES.CANCELLED);
});

test('host disconnect cancels the tournament and guests receive a closed signal', async () => {
  const bus = fakeBus();
  const host = makeSide(bus, 'host', { generateCode: () => 'ABCDE' });
  host.net.hostRoom({ token: 'host-token', head: 'metin', seed: 1 });
  await flush();
  const guest = makeSide(bus, 'guest');
  guest.net.joinRoom({ code: 'ABCDE', token: 'guest-1', head: 'emre' });
  await flush();
  host.net.setReady(true);
  guest.net.setReady(true);
  await flush();
  const started = startTournament(host.net.getState(), Date.now(), { heads: TEST_HEADS });
  assert(started.ok);
  host.net.commitState(started.state);
  await flush();
  assertEqual(guest.latest().state.phase, TOURNAMENT_PHASES.ROUND);

  // Kill the host peer without a graceful leave: the guest connection closes.
  const hostPeer = bus.peers.get(`${T.roomPrefix}ABCDE`);
  assert(hostPeer, 'host peer exists');
  hostPeer.destroy();
  await flush();
  await flush();
  assert(guest.closed.length >= 1, 'guest must be told the host/tournament is gone');
  assert(guest.closed[guest.closed.length - 1].message.includes('bağlantı'));
});

test('network disconnect/reconnect: same token resumes an away player, expired is rejected', async () => {
  const bus = fakeBus();
  let hostNet = null;
  const host = makeSide(bus, 'host', {
    generateCode: () => 'ABCDE',
    onPlayerDisconnect(playerId) {
      if (!hostNet) return;
      const result = handleTournamentDisconnect(hostNet.getState(), playerId, Date.now());
      if (result.ok) hostNet.commitState(result.state);
    },
  });
  hostNet = host.net;
  host.net.hostRoom({ token: 'host-token', head: 'metin', seed: 1 });
  await flush();
  const guest = makeSide(bus, 'guest');
  guest.net.joinRoom({ code: 'ABCDE', token: 'guest-1', head: 'emre' });
  await flush();
  host.net.setReady(true);
  guest.net.setReady(true);
  await flush();
  const started = startTournament(host.net.getState(), Date.now(), { heads: TEST_HEADS });
  assert(started.ok);
  host.net.commitState(started.state);
  await flush();
  assertEqual(guest.latest().state.phase, TOURNAMENT_PHASES.ROUND);

  // Guest disappears; host marks away and starts the 30s reconnect window.
  guest.net.close();
  await flush();
  await flush();
  assert(host.disconnects.includes('guest-1'), 'host notified about disconnect');
  assertEqual(hostNet.getState().players.find((p) => p.id === 'guest-1').away, true);
  assertEqual(guest.latest().state.phase, TOURNAMENT_PHASES.ROUND);

  // Same token reconnects with a new Peer connection within the window.
  const rejoined = makeSide(bus, 'guest2');
  rejoined.net.joinRoom({ code: 'ABCDE', token: 'guest-1', head: 'emre' });
  await flush();
  assert(rejoined.latest(), 'reconnected guest receives welcome state');
  assertEqual(rejoined.latest().state.players.find((p) => p.id === 'guest-1').away, false);
  assertEqual(hostNet.getState().players.find((p) => p.id === 'guest-1').connected, true);
  rejoined.net.close();
  await flush();

  // Expire the window in host state; a later reconnect with the same token fails.
  const awayResult = handleTournamentDisconnect(hostNet.getState(), 'guest-1', Date.now());
  // Player still away -> no-op; use pure expiry with far-future clock.
  const expired = expireTournamentDisconnects(
    hostNet.getState(),
    Date.now() + T.reconnectWindowMs + 1000,
  );
  hostNet.commitState(expired.state);
  await flush();
  const late = makeSide(bus, 'late');
  late.net.joinRoom({ code: 'ABCDE', token: 'guest-1', head: 'emre' });
  await flush();
  assertEqual(late.errors[late.errors.length - 1].reason, 'expired');
  assertEqual(hostNet.getState().players.find((p) => p.id === 'guest-1').away, true);
  assert(awayResult.ok, 'second disconnect while already away is harmless');
});

test('end-to-end simulated 8-slot tournament over fake star peers and bots', async () => {
  const bus = fakeBus();
  const now = Date.now();
  let hostSide = null;
  hostSide = makeSide(bus, 'host', {
    generateCode: () => 'ABCDE',
    onClientMessage(playerId, data) {
      const state = hostSide.net.getState();
      if (!state) return;
      if (data.t === 'match-ready') {
        const result = markMatchReady(state, data.matchId, playerId, now);
        if (result.ok) hostSide.net.commitState(result.state);
      } else if (data.t === 'match-created') {
        const result = setMatchRendezvous(
          state,
          data.matchId,
          playerId,
          data.code,
          data.mapId,
          now,
        );
        if (result.ok) hostSide.net.commitState(result.state);
      } else if (data.t === 'match-score') {
        const result = recordTournamentLiveScore(state, data.matchId, playerId, data.score);
        if (result.ok && result.state !== state) hostSide.net.commitState(result.state);
      } else if (data.t === 'match-result') {
        const result = reportMatchResult(state, data.matchId, playerId, data.score, now);
        if (result.ok) hostSide.net.commitState(result.state);
      }
    },
  });
  hostSide.net.hostRoom({ token: 'host-token', head: 'metin', seed: 42 });
  await flush();
  const guestTokens = ['g1', 'g2', 'g3', 'g4'];
  const guests = [];
  for (const token of guestTokens) {
    const side = makeSide(bus, token);
    side.net.joinRoom({ code: 'ABCDE', token, head: 'emre' });
    guests.push({ token, side });
    await flush();
  }
  assertEqual(hostSide.net.getState().players.length, 5);
  hostSide.net.setReady(true);
  for (const guest of guests) guest.side.net.setReady(true);
  await flush();
  const started = startTournament(hostSide.net.getState(), now, { heads: TEST_HEADS });
  assert(started.ok, `start failed: ${started.error || ''}`);
  hostSide.net.commitState(started.state);
  await flush();

  const clientFor = (playerId) => {
    if (playerId === 'host-token') return null;
    return guests.find((guest) => guest.token === playerId) || null;
  };
  const sendFromClient = (playerId, data) => {
    if (playerId === 'host-token') {
      hostSide.net.getState();
      // Local host player talks to the authority directly in main.js too.
      if (data.t === 'match-ready') {
        const state = hostSide.net.getState();
        const result = markMatchReady(state, data.matchId, playerId, now);
        if (result.ok) hostSide.net.commitState(result.state);
      } else if (data.t === 'match-created') {
        const state = hostSide.net.getState();
        const result = setMatchRendezvous(
          state,
          data.matchId,
          playerId,
          data.code,
          data.mapId,
          now,
        );
        if (result.ok) hostSide.net.commitState(result.state);
      } else if (data.t === 'match-result') {
        const state = hostSide.net.getState();
        const result = reportMatchResult(state, data.matchId, playerId, data.score, now);
        if (result.ok) hostSide.net.commitState(result.state);
      }
      return;
    }
    const client = clientFor(playerId);
    if (client) client.side.net.sendRequest(data);
  };
  const sentReady = new Set();
  const sentCreated = new Set();
  const sentResult = new Set();
  let simulatedSeen = false;

  for (let step = 0; step < 400; step += 1) {
    const state = hostSide.net.getState();
    if (!state) break;
    if (state.matches.some((match) => match.simulated)) simulatedSeen = true;
    if (state.phase === TOURNAMENT_PHASES.COMPLETE) break;
    const round = state.rounds[state.roundIndex];
    for (const matchId of round.matchIds) {
      const match = state.matches.find((item) => item.id === matchId);
      if (!match || match.status === 'done') continue;
      const humanIds = [match.homeId, match.awayId].filter((id) => {
        const player = state.players.find((row) => row.id === id);
        return player && !player.isBot && !player.away;
      });
      if (match.status === 'waiting') {
        for (const playerId of humanIds) {
          const key = `${matchId}:${playerId}`;
          if (match.readyIds.includes(playerId) || sentReady.has(key)) continue;
          sentReady.add(key);
          sendFromClient(playerId, { t: 'match-ready', matchId });
        }
      } else if (match.status === 'starting') {
        const key = `${matchId}:created`;
        if (sentCreated.has(key)) continue;
        sentCreated.add(key);
        sendFromClient(match.homeId, {
          t: 'match-created',
          matchId,
          code: 'ABCDE',
          mapId: 'classic',
        });
      } else if (match.status === 'live') {
        // Let bots win their human-vs-bot matches so later rounds include
        // bot-vs-bot simulations too; other matches go to the home player.
        const homeIsBot = state.players.find((player) => player.id === match.homeId)?.isBot;
        const awayIsBot = state.players.find((player) => player.id === match.awayId)?.isBot;
        const score = homeIsBot ? [2, 1] : awayIsBot ? [1, 2] : [2, 1];
        for (const playerId of humanIds) {
          const key = `${matchId}:${playerId}`;
          if (sentResult.has(key)) continue;
          sentResult.add(key);
          sendFromClient(playerId, { t: 'match-result', matchId, score });
        }
      }
    }
    await flush();
    await flush();
  }
  await flush();
  const finalState = hostSide.net.getState();
  assertEqual(finalState.phase, TOURNAMENT_PHASES.COMPLETE, 'simulated tournament ends complete');
  assert(finalState.podium && finalState.podium.first && finalState.podium.second && finalState.podium.third);
  assert(simulatedSeen, 'bot-vs-bot matches were simulated by the host');
  assertEqual(finalState.players.length, 8, '8 slots filled with 5 humans and 3 bots');
  for (const guest of guests) {
    const latest = guest.side.latest();
    assert(latest, `${guest.token} received state updates`);
    assertEqual(latest.state.phase, TOURNAMENT_PHASES.COMPLETE, `${guest.token} sees podium`);
    assertEqual(latest.state.podium.first, finalState.podium.first, 'all peers agree on champion');
  }
});
