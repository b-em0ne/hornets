// Star-topology PeerJS transport for the Tournament Room. Only the host talks
// to every client; clients send requests and receive plain room-state copies.
// No DOM, no timers required by callers, PeerJS factory injectable for tests.
import { CONFIG } from './config.js';
import { DEFAULT_HEAD_ID } from './heads.js';
import { generateRoomCode, isValidCode, normalizeCode } from './online.js';
import {
  TOURNAMENT_STATE_VERSION,
  createTournamentRoom,
  joinTournamentRoom,
  leaveTournamentRoom,
  reconnectTournamentPlayer,
  setTournamentBotDifficulty,
  setTournamentHead,
  setTournamentMatchSeconds,
  setTournamentReady,
} from './tournament.js';

const T = CONFIG.tournament;
// Wire/game version can be overridden in headless tests to exercise mismatches.
const DEFAULT_VERSION = T.protocolVersion;

function cleanHead(value) {
  return typeof value === 'string' && value ? value : DEFAULT_HEAD_ID;
}

function cleanName(value, fallbackHead) {
  const fallback = cleanHead(fallbackHead);
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function errorText(reason, detail = '') {
  switch (reason) {
    case 'version':
      return (
        detail ||
        `Sürüm uyuşmazlığı: iki cihaz da aynı oyun sürümünü kullanmalı (v${T.protocolVersion}).`
      );
    case 'full':
      return `Turnuva odası dolu (en fazla ${T.maxPlayers} oyuncu).`;
    case 'started':
      return 'Turnuva çoktan başladı; geç katılamazsın.';
    case 'duplicate':
      return 'Bu oyuncu oturumu zaten odada.';
    case 'invalid':
      return 'Geçersiz turnuva isteği.';
    case 'not-ready':
      return 'Oda henüz hazır değil, lütfen tekrar dene.';
    case 'expired':
      return 'Yeniden bağlanma süresi doldu; bot senin yerine devam ediyor.';
    case 'finished':
      return 'Turnuva tamamlandı.';
    case 'already-connected':
      return 'Bu oyuncu oturumu zaten odada.';
    default:
      return detail || 'Turnuva odası isteği reddedildi.';
  }
}

function isRoomState(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      value.version === TOURNAMENT_STATE_VERSION &&
      Array.isArray(value.players) &&
      typeof value.phase === 'string',
  );
}

export function createTournamentNet(options = {}) {
  const handlers = options.handlers || {};
  const VERSION = options.protocolVersion ?? DEFAULT_VERSION;
  const setTimeoutFn =
    options.setTimeout || ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearTimeoutFn =
    options.clearTimeout || ((id) => globalThis.clearTimeout(id));
  const randomCode = options.generateCode || generateRoomCode;
  const randomSeed =
    options.randomSeed ||
    (() => {
      const values = new Uint32Array(1);
      if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(values);
      else values[0] = Math.floor(Math.random() * 0xffffffff);
      return (values[0] || 1) >>> 0;
    });

  let session = 0;
  let role = null;
  let code = null;
  let localId = null;
  let roomState = null;
  let peer = null;
  let hostConn = null;
  let hostConnTimeout = 0;
  let connectTimer = 0;
  const connections = new Map();

  const emit = (name, ...args) => {
    if (typeof handlers[name] === 'function') handlers[name](...args);
  };

  function peerFactory(id) {
    if (typeof options.peerFactory === 'function') return options.peerFactory(id);
    const Ctor = options.Peer || globalThis.Peer;
    if (typeof Ctor !== 'function') throw new Error('peer-unavailable');
    return id ? new Ctor(id) : new Ctor();
  }

  function send(target, data) {
    if (!target || typeof target.send !== 'function') return false;
    try {
      target.send(data);
      return true;
    } catch {
      return false;
    }
  }

  function detach(target) {
    if (!target) return;
    try {
      if (typeof target.close === 'function') target.close();
    } catch {
      // Already closed.
    }
  }

  function clearTimers() {
    if (connectTimer) clearTimeoutFn(connectTimer);
    if (hostConnTimeout) clearTimeoutFn(hostConnTimeout);
    connectTimer = 0;
    hostConnTimeout = 0;
  }

  function teardown() {
    session += 1;
    clearTimers();
    const oldConnections = [...connections.entries()];
    connections.clear();
    for (const [conn, entry] of oldConnections) {
      if (entry?.timer) clearTimeoutFn(entry.timer);
      detach(conn);
    }
    const oldHostConn = hostConn;
    hostConn = null;
    detach(oldHostConn);
    const oldPeer = peer;
    peer = null;
    if (oldPeer) {
      try {
        if (typeof oldPeer.destroy === 'function') oldPeer.destroy();
      } catch {
        // Already destroyed.
      }
    }
    roomState = null;
  }

  function fail(message, reason = 'error') {
    teardown();
    role = null;
    code = null;
    emit('onError', message, reason);
  }

  function lost(message, reason = 'disconnected') {
    const wasRole = role;
    teardown();
    role = null;
    emit('onClosed', message, reason, wasRole);
  }

  function broadcastState() {
    if (role !== 'host' || !roomState) return;
    for (const [conn, entry] of connections) {
      if (!entry.playerId) continue;
      send(conn, { t: 'state', v: VERSION, state: roomState });
    }
  }

  function commitHostState(next) {
    if (!next || next === roomState) return false;
    roomState = next;
    broadcastState();
    emit('onState', roomState, localId);
    return true;
  }

  function rejectConnection(conn, reason, detail = '') {
    send(conn, {
      t: 'error',
      v: VERSION,
      reason,
      message: errorText(reason, detail),
    });
    const my = session;
    setTimeoutFn(() => {
      if (my !== session) return;
      const entry = connections.get(conn);
      if (entry && !entry.playerId) {
        connections.delete(conn);
        detach(conn);
      }
    }, 400);
  }

  function dropHostConnection(entry) {
    const conn = entry?.conn;
    if (!entry || connections.get(conn) !== entry) return;
    connections.delete(conn);
    if (entry.timer) clearTimeoutFn(entry.timer);
    detach(conn);
    if (role !== 'host' || !entry.playerId) return;
    // Lobby disconnects simply free the slot. In-tournament takeovers are
    // handled by the bracket layer in a later step.
    if (roomState?.phase === 'lobby') {
      const result = leaveTournamentRoom(roomState, entry.playerId);
      if (result.ok) {
        roomState = result.state;
        broadcastState();
        emit('onState', roomState, localId);
      }
    } else if (roomState?.phase === 'round') {
      emit('onPlayerDisconnect', entry.playerId);
    }
  }

  function handleHostData(entry, data) {
    if (!data || typeof data !== 'object' || connections.get(entry.conn) !== entry) return;
    if (data.t === 'ping') {
      send(entry.conn, { t: 'pong', ts: data.ts });
      return;
    }

    if (!entry.playerId) {
      if (data.t !== 'hello') return;
      if (data.v !== VERSION) {
        rejectConnection(entry.conn, 'version');
        return;
      }
      const token = typeof data.token === 'string' ? data.token.trim() : '';
      if (!token || token.length > 128) {
        rejectConnection(entry.conn, 'invalid');
        return;
      }
      if (!roomState) {
        rejectConnection(entry.conn, 'not-ready');
        return;
      }
      const duplicate = [...connections.values()].some(
        (other) => other !== entry && other.playerId === token && other.conn?.open,
      );
      if (duplicate) {
        rejectConnection(entry.conn, 'duplicate');
        return;
      }
      if (roomState.phase === 'round') {
        const existing = roomState.players.find(
          (player) => player.id === token && !player.isBot,
        );
        if (!existing) {
          rejectConnection(entry.conn, 'started');
          return;
        }
        const resumed = reconnectTournamentPlayer(roomState, token, Date.now());
        if (!resumed.ok) {
          rejectConnection(
            entry.conn,
            resumed.error === 'already-connected' ? 'duplicate' : resumed.error,
          );
          return;
        }
        entry.playerId = token;
        if (entry.timer) {
          clearTimeoutFn(entry.timer);
          entry.timer = 0;
        }
        roomState = resumed.state;
        send(entry.conn, {
          t: 'welcome',
          v: VERSION,
          localId: token,
          state: roomState,
        });
        broadcastState();
        emit('onState', roomState, localId);
        return;
      }
      if (roomState.phase !== 'lobby') {
        rejectConnection(
          entry.conn,
          roomState.phase === 'complete' ? 'finished' : 'started',
        );
        return;
      }
      const joined = joinTournamentRoom(roomState, {
        id: token,
        head: cleanHead(data.head),
        name: cleanName(data.name, data.head),
      });
      if (!joined.ok) {
        rejectConnection(entry.conn, joined.error);
        return;
      }
      entry.playerId = token;
      if (entry.timer) {
        clearTimeoutFn(entry.timer);
        entry.timer = 0;
      }
      roomState = joined.state;
      send(entry.conn, {
        t: 'welcome',
        v: VERSION,
        localId: token,
        state: roomState,
      });
      broadcastState();
      emit('onState', roomState, localId);
      return;
    }

    switch (data.t) {
      case 'head': {
        const result = setTournamentHead(roomState, entry.playerId, cleanHead(data.head));
        if (result.ok) commitHostState(result.state);
        return;
      }
      case 'ready': {
        const result = setTournamentReady(roomState, entry.playerId, Boolean(data.ready));
        if (result.ok) commitHostState(result.state);
        return;
      }
      case 'leave': {
        if (entry.playerId === localId) return;
        const result = leaveTournamentRoom(roomState, entry.playerId);
        if (!result.ok) return;
        const conn = entry.conn;
        entry.playerId = null;
        if (entry.timer) clearTimeoutFn(entry.timer);
        roomState = result.state;
        broadcastState();
        connections.delete(conn);
        detach(conn);
        emit('onState', roomState, localId);
        return;
      }
      case 'settings': {
        if (entry.playerId !== localId) {
          send(entry.conn, {
            t: 'error',
            reason: 'host-only',
            message: 'Bot zorluğunu yalnızca ev sahibi seçebilir.',
          });
        }
        return;
      }
      default:
        if (entry.playerId) emit('onClientMessage', entry.playerId, data);
    }
  }

  function attachIncoming(incoming) {
    const entry = { conn: incoming, playerId: null, timer: 0 };
    connections.set(incoming, entry);
    entry.timer = setTimeoutFn(() => {
      if (connections.get(incoming) === entry && !entry.playerId) {
        connections.delete(incoming);
        detach(incoming);
      }
    }, T.pendingHandshakeTimeoutMs);

    const my = session;
    incoming.on('data', (data) => {
      if (my !== session || connections.get(incoming) !== entry) return;
      handleHostData(entry, data);
    });
    incoming.on('close', () => {
      if (my !== session) return;
      dropHostConnection(entry);
    });
    incoming.on('error', () => {
      if (my !== session) return;
      if (!entry.playerId || !incoming.open) dropHostConnection(entry);
    });
  }

  function hostRoom({ token, head = DEFAULT_HEAD_ID, name = '', botDifficulty, matchSeconds, seed } = {}) {
    teardown();
    role = 'host';
    localId = String(token || 'host');
    const ownHead = cleanHead(head);
    const ownName = cleanName(name, ownHead);
    const roomSeed = seed !== undefined ? seed : randomSeed();
    code = null;
    hostConn = null;
    if (typeof options.peerFactory !== 'function') {
      const Ctor = options.Peer || globalThis.Peer;
      if (typeof Ctor !== 'function') {
        fail('PeerJS yüklenemedi. İnternet bağlantını kontrol edip sayfayı yenile.');
        return;
      }
    }

    let attempts = 0;
    const tryCreate = () => {
      if (role !== 'host') return;
      const candidate = randomCode();
      const peerId = T.roomPrefix + candidate;
      let thisPeer;
      try {
        thisPeer = peerFactory(peerId);
      } catch (error) {
        fail(
          `Eşleştirme servisine ulaşılamadı (${error?.type || 'ağ'}). İnternet bağlantını kontrol edip tekrar dene.`,
        );
        return;
      }
      const my = ++session;
      peer = thisPeer;
      let opened = false;

      thisPeer.on('open', () => {
        if (my !== session || thisPeer !== peer) return;
        opened = true;
        code = candidate;
        roomState = createTournamentRoom({
          code,
          hostId: localId,
          hostHead: ownHead,
          hostName: ownName,
          botDifficulty,
          matchSeconds,
          seed: roomSeed,
        });
        emit('onRoomCode', code);
        emit('onState', roomState, localId);
      });

      thisPeer.on('connection', (incoming) => {
        if (my !== session || thisPeer !== peer) return;
        attachIncoming(incoming);
      });

      thisPeer.on('disconnected', () => {
        if (my !== session || thisPeer !== peer) return;
        if (opened && typeof thisPeer.reconnect === 'function') {
          setTimeoutFn(() => {
            if (my !== session || thisPeer !== peer) return;
            try {
              if (!thisPeer.destroyed) thisPeer.reconnect();
            } catch {
              // Reconnect failed; existing peer connections keep working.
            }
          }, 800);
        }
      });

      thisPeer.on('error', (error) => {
        if (my !== session || thisPeer !== peer) return;
        if (!opened && error?.type === 'unavailable-id') {
          try {
            if (typeof thisPeer.destroy === 'function') thisPeer.destroy();
          } catch {
            // ignore
          }
          if (peer === thisPeer) peer = null;
          attempts += 1;
          if (attempts < T.createAttempts) tryCreate();
          else fail('Boş bir turnuva kodu ayrılamadı. Lütfen tekrar dene.');
          return;
        }
        if (!opened) {
          fail(
            `Eşleştirme servisine ulaşılamadı (${error?.type || 'ağ'}). İnternet bağlantını kontrol edip tekrar dene.`,
          );
        }
      });
    };

    tryCreate();
  }

  function sendToPlayer(playerId, data) {
    if (role !== 'host') return false;
    for (const [conn, entry] of connections) {
      if (entry.playerId === playerId) return send(conn, data);
    }
    return false;
  }

  function sendToAllJoined(data, exceptPlayerId = null) {
    if (role !== 'host') return 0;
    let count = 0;
    for (const [conn, entry] of connections) {
      if (!entry.playerId || entry.playerId === exceptPlayerId) continue;
      if (send(conn, data)) count += 1;
    }
    return count;
  }

  function handleGuestData(data, target) {
    if (!data || typeof data !== 'object' || target !== hostConn) return;
    switch (data.t) {
      case 'welcome': {
        if (role !== 'guest' || roomState) return;
        if (data.v !== VERSION || data.localId !== localId || !isRoomState(data.state)) {
          failJoin(errorText('version'));
          return;
        }
        roomState = data.state;
        if (connectTimer) {
          clearTimeoutFn(connectTimer);
          connectTimer = 0;
        }
        emit('onState', roomState, localId);
        return;
      }
      case 'state': {
        if (role !== 'guest' || !roomState || !isRoomState(data.state)) return;
        roomState = data.state;
        emit('onState', roomState, localId);
        return;
      }
      case 'error': {
        const message = data.message || errorText(data.reason);
        if (roomState) {
          emit('onNotice', message, data.reason || 'error');
        } else {
          failJoin(message, data.reason);
        }
        return;
      }
      case 'cancelled': {
        if (role !== 'guest') return;
        lost('Ev sahibi turnuvayı iptal etti.', 'cancelled');
        return;
      }
      case 'pong':
        return;
      default:
        if (roomState) emit('onHostMessage', data);
    }
  }

  function failJoin(message, reason = 'error') {
    teardown();
    role = null;
    code = null;
    emit('onError', message, reason);
  }

  function attachGuestConnection(target) {
    const my = session;
    const opened = () => {
      if (my !== session || target !== hostConn) return;
      send(target, {
        t: 'hello',
        v: VERSION,
        token: localId,
        head: hostHead,
        name: hostName,
      });
    };
    target.on('open', opened);
    if (target.open) opened();
    target.on('data', (data) => {
      if (my !== session || target !== hostConn) return;
      handleGuestData(data, target);
    });
    target.on('close', () => {
      if (my !== session || target !== hostConn) return;
      if (roomState) lost('Turnuva odasıyla bağlantı kesildi.');
      else failJoin('Bağlantı kesildi. Lütfen tekrar dene.');
    });
    target.on('error', () => {
      if (my !== session || target !== hostConn) return;
      if (!target.open) {
        if (roomState) lost('Turnuva odasıyla bağlantı kesildi.');
        else failJoin('Bağlantı kurulamadı. Lütfen tekrar dene.');
      }
    });
  }

  let hostHead = DEFAULT_HEAD_ID;
  let hostName = '';

  function joinRoom({ code: rawCode, token, head = DEFAULT_HEAD_ID, name = '' } = {}) {
    const normalized = normalizeCode(rawCode);
    if (!isValidCode(normalized)) {
      emit(
        'onError',
        `Geçerli bir ${CONFIG.online.roomCodeLength} karakterli turnuva kodu gir.`,
        'invalid-code',
      );
      return;
    }
    teardown();
    role = 'guest';
    localId = String(token || 'guest');
    hostHead = cleanHead(head);
    hostName = cleanName(name, hostHead);
    code = normalized;
    hostConn = null;
    if (typeof options.peerFactory !== 'function') {
      const Ctor = options.Peer || globalThis.Peer;
      if (typeof Ctor !== 'function') {
        fail('PeerJS yüklenemedi. İnternet bağlantını kontrol edip sayfayı yenile.');
        return;
      }
    }

    let thisPeer;
    try {
      thisPeer = peerFactory();
    } catch (error) {
      fail(
        `Eşleştirme servisine ulaşılamadı (${error?.type || 'ağ'}). İnternet bağlantını kontrol edip tekrar dene.`,
      );
      return;
    }
    const my = ++session;
    peer = thisPeer;
    let opened = false;

    const timeout = () => {
      if (my !== session || thisPeer !== peer || roomState) return;
      failJoin(
        'Bağlantı zaman aşımına uğradı. Oda kodunu ve ev sahibinin hâlâ beklediğini kontrol edip tekrar dene.',
        'timeout',
      );
    };
    connectTimer = setTimeoutFn(timeout, T.connectTimeoutMs);

    thisPeer.on('open', () => {
      if (my !== session || thisPeer !== peer) return;
      opened = true;
      try {
        const target = thisPeer.connect(T.roomPrefix + normalized, {
          reliable: true,
          serialization: 'json',
        });
        hostConn = target;
        attachGuestConnection(target);
      } catch {
        failJoin('Turnuva odasına bağlantı açılamadı. Lütfen tekrar dene.');
      }
    });

    thisPeer.on('error', (error) => {
      if (my !== session || thisPeer !== peer) return;
      if (error?.type === 'peer-unavailable') {
        failJoin(
          'Turnuva kodu yanlış — bu kodla açık bir turnuva odası yok. Kodu kontrol edip tekrar dene.',
          'peer-unavailable',
        );
      } else if (!opened) {
        failJoin(
          `Eşleştirme servisine ulaşılamadı (${error?.type || 'ağ'}). İnternet bağlantını kontrol edip tekrar dene.`,
        );
      } else if (
        error?.type === 'webrtc' ||
        error?.type === 'network' ||
        error?.type === 'socket-error'
      ) {
        failJoin('Bağlantı kurulamadı. Ağ WebRTC\'yi engelliyor olabilir veya ev sahibi odadan ayrılmış olabilir.');
      }
    });
  }

  function hostAction(fn) {
    if (role !== 'host' || !roomState) return { ok: false, error: 'not-host' };
    const result = fn(roomState);
    if (result.ok) commitHostState(result.state);
    return result;
  }

  function setReady(ready) {
    if (role === 'guest') {
      if (!roomState || !hostConn) return false;
      return send(hostConn, { t: 'ready', ready: Boolean(ready) });
    }
    return hostAction((state) => setTournamentReady(state, localId, Boolean(ready))).ok;
  }

  function setHead(head) {
    if (role === 'guest') {
      if (!roomState || !hostConn) return false;
      return send(hostConn, { t: 'head', head: cleanHead(head) });
    }
    return hostAction((state) => setTournamentHead(state, localId, cleanHead(head))).ok;
  }

  function setBotDifficulty(value) {
    return hostAction((state) => setTournamentBotDifficulty(state, localId, value)).ok;
  }

  function setMatchSeconds(value) {
    return hostAction((state) => setTournamentMatchSeconds(state, localId, value)).ok;
  }

  function leave() {
    if (role === 'guest') {
      if (hostConn && roomState) send(hostConn, { t: 'leave' });
      teardown();
      role = null;
      code = null;
      return;
    }
    if (role === 'host') {
      if (roomState) {
        const result = leaveTournamentRoom(roomState, localId);
        if (result.ok) {
          roomState = result.state;
          sendToAllJoined({ t: 'cancelled', reason: 'host_left' });
        }
      }
      teardown();
      role = null;
      code = null;
    }
  }

  function close() {
    teardown();
    role = null;
    code = null;
    localId = null;
    hostConn = null;
  }

  return {
    hostRoom,
    joinRoom,
    setReady,
    setHead,
    setBotDifficulty,
    setMatchSeconds,
    leave,
    close,
    commitState: commitHostState,
    sendRequest(data) {
      if (role !== 'guest' || !roomState || !hostConn) return false;
      if (!data || typeof data !== 'object') return false;
      return send(hostConn, data);
    },
    sendToPlayer,
    sendToAllJoined,
    getRole: () => role,
    getCode: () => code,
    getState: () => roomState,
    getLocalId: () => localId,
    isHost: () => role === 'host',
    isGuest: () => role === 'guest',
  };
}
