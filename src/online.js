// PeerJS (WebRTC) room transport. No game server: public PeerJS signaling is
// used only to introduce the two browsers; gameplay goes browser-to-browser.
import { CONFIG } from './config.js';

const NET = CONFIG.online;
const VERSION = NET.protocolVersion;

export function normalizeCode(value) {
  return String(value || '').trim().toUpperCase();
}

export function isValidCode(code) {
  return (
    code.length === NET.roomCodeLength &&
    [...code].every((char) => NET.roomAlphabet.includes(char))
  );
}

export function generateRoomCode() {
  const chars = [];
  const values = new Uint32Array(NET.roomCodeLength);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(values);
  else for (let i = 0; i < values.length; i += 1) values[i] = Math.floor(Math.random() * 2 ** 32);
  for (let i = 0; i < NET.roomCodeLength; i += 1) {
    chars.push(NET.roomAlphabet[values[i] % NET.roomAlphabet.length]);
  }
  return chars.join('');
}

function cleanInput(input) {
  return {
    left: Boolean(input?.left),
    right: Boolean(input?.right),
    jump: Boolean(input?.jump),
    kick: Boolean(input?.kick),
  };
}

export function createOnline(handlers = {}) {
  let session = 0;
  let role = null;
  let code = null;
  let ownHead = null;
  let peer = null;
  let conn = null;
  let ready = false;
  let lastSnapshotSeq = -1;
  let pingTimer = 0;
  let connectTimer = 0;
  let connTimer = 0;
  let pingMs = null;

  const emit = (name, ...args) => {
    if (typeof handlers[name] === 'function') handlers[name](...args);
  };

  function clearTimers() {
    clearInterval(pingTimer);
    clearTimeout(connectTimer);
    clearTimeout(connTimer);
    pingTimer = 0;
    connectTimer = 0;
    connTimer = 0;
  }

  function send(data, target = conn) {
    if (!target) return false;
    try {
      if (typeof target.send !== 'function') return false;
      target.send(data);
      return true;
    } catch {
      return false;
    }
  }

  function detach(target) {
    if (!target) return;
    try {
      target.close();
    } catch {
      // Already closed.
    }
  }

  function teardown() {
    session += 1;
    clearTimers();
    const oldConn = conn;
    const oldPeer = peer;
    conn = null;
    peer = null;
    ready = false;
    detach(oldConn);
    if (oldPeer) {
      try {
        oldPeer.destroy();
      } catch {
        // Already destroyed.
      }
    }
  }

  function lost(message) {
    const wasRole = role;
    teardown();
    role = null;
    emit('onDisconnected', message, wasRole);
  }

  function fail(message) {
    teardown();
    role = null;
    emit('onError', message);
  }

  function sendPing() {
    send({ t: 'ping', ts: Date.now() });
  }

  function startPing() {
    clearInterval(pingTimer);
    pingMs = null;
    sendPing();
    pingTimer = setInterval(sendPing, NET.pingIntervalMs);
  }

  function markReady(info) {
    if (ready) return;
    ready = true;
    clearTimeout(connectTimer);
    clearTimeout(connTimer);
    startPing();
    emit('onReady', info);
  }

  function handleData(data, source) {
    if (!data || typeof data !== 'object' || source !== conn) return;
    switch (data.t) {
      case 'hello': {
        if (role !== 'host' || ready) return;
        if (data.v !== VERSION) {
          const source = conn;
          const message = `Version mismatch: opponent is v${data.v ?? '?'}, you are v${VERSION}. Both devices need the same game version.`;
          send({ t: 'error', reason: 'version', v: VERSION }, source);
          setTimeout(() => {
            if (source === conn) fail(message);
          }, 250);
          return;
        }
        ownHead = ownHead || 'head1';
        send({ t: 'welcome', v: VERSION, head: ownHead, code });
        markReady({ role: 'host', head: data.head || null });
        return;
      }
      case 'welcome': {
        if (role !== 'guest' || ready) return;
        if (data.v !== VERSION) {
          send({ t: 'error', reason: 'version', v: VERSION }, conn);
          fail(
            `Version mismatch: host is v${data.v ?? '?'}, you are v${VERSION}. Both devices need the same game version.`,
          );
          return;
        }
        markReady({ role: 'guest', head: data.head || null });
        return;
      }
      case 'error': {
        if (!ready && data.reason === 'full') {
          fail('This room is full. Ask the host for a new room.');
          return;
        }
        if (!ready && data.reason === 'version') {
          fail(
            `Version mismatch: host is v${data.v ?? '?'}, you are v${VERSION}. Both devices need the same game version.`,
          );
          return;
        }
        return;
      }
      case 'ping':
        send({ t: 'pong', ts: data.ts }, source);
        return;
      case 'pong': {
        if (typeof data.ts !== 'number') return;
        pingMs = Math.max(0, Math.round(Date.now() - data.ts));
        emit('onPing', pingMs);
        return;
      }
      case 'input':
        if (role === 'host' && ready) emit('onRemoteInput', cleanInput(data.input));
        return;
      case 'snap':
        if (role !== 'guest' || !ready) return;
        if (!Number.isInteger(data.seq) || data.seq <= lastSnapshotSeq) return;
        if (!data.state || typeof data.state !== 'object') return;
        lastSnapshotSeq = data.seq;
        emit('onSnapshot', data.seq, data.state);
        return;
      case 'rematch':
        if (ready) emit('onRemoteRematch');
        return;
      default:
    }
  }

  function handleClose(source, reason = 'Connection lost.') {
    if (source !== conn) return;
    const wasRole = role;
    if (wasRole === 'host') lost('Opponent disconnected.');
    else if (wasRole === 'guest') lost('Connection lost. The host may have left, or the network dropped.');
    else lost(reason);
  }

  function attachConnection(target, incomingConn = false) {
    conn = target;
    const my = session;
    const myRole = role;

    const opened = () => {
      if (my !== session || target !== conn) return;
      if (myRole === 'guest') {
        send({ t: 'hello', v: VERSION, head: ownHead });
      }
    };

    target.on('open', opened);
    if (target.open) opened();

    if (incomingConn) {
      clearTimeout(connTimer);
      connTimer = setTimeout(() => {
        if (my !== session || target !== conn || ready) return;
        conn = null;
        detach(target);
      }, NET.connectTimeoutMs);
    }

    target.on('data', (data) => {
      if (my !== session || target !== conn) return;
      handleData(data, target);
    });
    target.on('close', () => {
      if (my !== session || target !== conn) return;
      handleClose(target);
    });
    target.on('error', () => {
      if (my !== session || target !== conn) return;
      if (!ready || (target && target.open === false)) handleClose(target);
    });
  }

  function rejectFull(incoming) {
    const reject = () => {
      send({ t: 'error', reason: 'full', v: VERSION }, incoming);
      setTimeout(() => detach(incoming), 400);
    };
    if (incoming.open) reject();
    else incoming.on('open', reject);
  }

  function createRoom(head) {
    teardown();
    role = 'host';
    ownHead = head || null;
    code = null;
    lastSnapshotSeq = -1;
    pingMs = null;
    if (typeof Peer !== 'function') {
      fail('PeerJS failed to load. Check your internet connection and refresh the page.');
      return;
    }
    let attempts = 0;

    const tryCreate = () => {
      if (role !== 'host') return;
      const candidate = generateRoomCode();
      const peerId = NET.roomPrefix + candidate;
      const thisPeer = new Peer(peerId);
      const my = ++session;
      peer = thisPeer;
      let opened = false;

      thisPeer.on('open', () => {
        if (my !== session || thisPeer !== peer) return;
        opened = true;
        code = candidate;
        emit('onRoomCode', candidate);
      });

      thisPeer.on('connection', (incoming) => {
        if (my !== session || thisPeer !== peer) return;
        if (conn) {
          rejectFull(incoming);
          return;
        }
        attachConnection(incoming, true);
      });

      thisPeer.on('disconnected', () => {
        if (my !== session || thisPeer !== peer) return;
        if (!conn && opened && typeof thisPeer.reconnect === 'function') {
          setTimeout(() => {
            if (my !== session || thisPeer !== peer) return;
            try {
              if (!thisPeer.destroyed) thisPeer.reconnect();
            } catch {
              // Reconnect failed; lobby timeout/error will surface it.
            }
          }, 800);
        }
      });

      thisPeer.on('error', (error) => {
        if (my !== session || thisPeer !== peer) return;
        if (!opened && error?.type === 'unavailable-id') {
          try {
            thisPeer.destroy();
          } catch {
            // ignore
          }
          if (peer === thisPeer) peer = null;
          attempts += 1;
          if (attempts < NET.createAttempts) tryCreate();
          else fail('Could not reserve a free room code. Please try again.');
          return;
        }
        if (conn) {
          if (!conn.open) handleClose(conn);
          return;
        }
        if (!opened) {
          fail(`Could not reach the matchmaking service (${error?.type || 'network'}). Check your internet connection and try again.`);
        }
      });
    };

    tryCreate();
  }

  function joinRoom(rawCode, head) {
    const normalized = normalizeCode(rawCode);
    if (!isValidCode(normalized)) {
      emit('onError', `Enter a valid ${NET.roomCodeLength}-character room code.`);
      return;
    }
    teardown();
    role = 'guest';
    ownHead = head || null;
    code = normalized;
    lastSnapshotSeq = -1;
    pingMs = null;
    if (typeof Peer !== 'function') {
      fail('PeerJS failed to load. Check your internet connection and refresh the page.');
      return;
    }
    const thisPeer = new Peer();
    const my = ++session;
    peer = thisPeer;
    let opened = false;

    const timeout = () => {
      if (my !== session || thisPeer !== peer || ready) return;
      fail('Connection timed out. Check the room code and that the host is still waiting.');
    };
    connectTimer = setTimeout(timeout, NET.connectTimeoutMs);

    const failJoin = (message) => {
      if (my !== session || thisPeer !== peer) return;
      teardown();
      role = null;
      emit('onError', message);
    };

    thisPeer.on('open', () => {
      if (my !== session || thisPeer !== peer) return;
      opened = true;
      try {
        const target = thisPeer.connect(NET.roomPrefix + normalized, {
          reliable: true,
          serialization: 'json',
        });
        attachConnection(target);
      } catch {
        failJoin('Could not open a connection to that room. Try again.');
      }
    });

    thisPeer.on('error', (error) => {
      if (my !== session || thisPeer !== peer) return;
      if (error?.type === 'peer-unavailable') {
        failJoin('Wrong room code — no open room has that code. Check the code and try again.');
      } else if (!opened) {
        failJoin(`Could not reach the matchmaking service (${error?.type || 'network'}). Check your internet connection and try again.`);
      } else if (error?.type === 'webrtc' || error?.type === 'network' || error?.type === 'socket-error') {
        failJoin('Connection failed. The network may be blocking WebRTC, or the host left the room.');
      }
    });
  }

  function close() {
    teardown();
    role = null;
    code = null;
    ownHead = null;
    lastSnapshotSeq = -1;
    pingMs = null;
  }

  return {
    createRoom,
    joinRoom,
    close,
    isHost: () => role === 'host',
    isGuest: () => role === 'guest',
    isConnected: () => Boolean(conn && conn.open && ready),
    getCode: () => code,
    getPing: () => pingMs,
    sendInput(input) {
      if (role !== 'guest' || !ready) return false;
      return send({ t: 'input', input: cleanInput(input) });
    },
    sendSnapshot(seq, state) {
      if (role !== 'host' || !ready) return false;
      return send({ t: 'snap', seq, state });
    },
    sendRematch() {
      if (!ready) return false;
      return send({ t: 'rematch' });
    },
  };
}
