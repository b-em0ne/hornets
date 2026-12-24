// PeerJS (WebRTC) room transport. No game server: public PeerJS signaling is
// used only to introduce the two browsers; gameplay goes browser-to-browser.
import { CONFIG, normalizeMatchSeconds } from './config.js';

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
    fireShot: Boolean(input?.fireShot),
  };
}

export function createOnline(handlers = {}) {
  let session = 0;
  let role = null;
  let code = null;
  let ownHead = null;
  let ownSeconds = CONFIG.match.durationSeconds;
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
          const message = `Sürüm uyuşmazlığı: rakip v${data.v ?? '?'}, sen v${VERSION}. İki cihaz da aynı oyun sürümünü kullanmalı.`;
          send({ t: 'error', reason: 'version', v: VERSION }, source);
          setTimeout(() => {
            if (source === conn) fail(message);
          }, 250);
          return;
        }
        ownHead = ownHead || 'metin';
        send({ t: 'welcome', v: VERSION, head: ownHead, code, seconds: ownSeconds });
        markReady({ role: 'host', head: data.head || null, seconds: ownSeconds });
        return;
      }
      case 'welcome': {
        if (role !== 'guest' || ready) return;
        if (data.v !== VERSION) {
          send({ t: 'error', reason: 'version', v: VERSION }, conn);
          fail(
            `Sürüm uyuşmazlığı: sunucu v${data.v ?? '?'}, sen v${VERSION}. İki cihaz da aynı oyun sürümünü kullanmalı.`,
          );
          return;
        }
        markReady({
          role: 'guest',
          head: data.head || null,
          seconds: normalizeMatchSeconds(data.seconds),
        });
        return;
      }
      case 'error': {
        if (!ready && data.reason === 'full') {
          fail('Bu oda dolu. Sunucudan yeni bir oda istemelisin.');
          return;
        }
        if (!ready && data.reason === 'version') {
          fail(
            `Sürüm uyuşmazlığı: sunucu v${data.v ?? '?'}, sen v${VERSION}. İki cihaz da aynı oyun sürümünü kullanmalı.`,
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
      case 'emoji': {
        if (!ready) return;
        const index = Number(data.index);
        if (Number.isInteger(index) && index >= 0 && index < CONFIG.emojis.count) {
          emit('onEmoji', index);
        }
        return;
      }
      default:
    }
  }

  function handleClose(source, reason = 'Bağlantı kesildi.') {
    if (source !== conn) return;
    const wasRole = role;
    if (wasRole === 'host') lost('Rakip bağlantıyı kesti.');
    else if (wasRole === 'guest') lost('Bağlantı kesildi. Sunucu ayrılmış veya ağ kopmuş olabilir.');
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

  function createRoom(head, seconds = CONFIG.match.durationSeconds) {
    teardown();
    role = 'host';
    ownHead = head || null;
    ownSeconds = normalizeMatchSeconds(seconds);
    code = null;
    lastSnapshotSeq = -1;
    pingMs = null;
    if (typeof Peer !== 'function') {
      fail('PeerJS yüklenemedi. İnternet bağlantını kontrol edip sayfayı yenile.');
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
          else fail('Boş bir oda kodu ayrılamadı. Lütfen tekrar dene.');
          return;
        }
        if (conn) {
          if (!conn.open) handleClose(conn);
          return;
        }
        if (!opened) {
          fail(`Eşleştirme servisine ulaşılamadı (${error?.type || 'ağ'}). İnternet bağlantını kontrol edip tekrar dene.`);
        }
      });
    };

    tryCreate();
  }

  function joinRoom(rawCode, head) {
    const normalized = normalizeCode(rawCode);
    if (!isValidCode(normalized)) {
      emit('onError', `Geçerli bir ${NET.roomCodeLength} karakterli oda kodu gir.`);
      return;
    }
    teardown();
    role = 'guest';
    ownHead = head || null;
    code = normalized;
    lastSnapshotSeq = -1;
    pingMs = null;
    if (typeof Peer !== 'function') {
      fail('PeerJS yüklenemedi. İnternet bağlantını kontrol edip sayfayı yenile.');
      return;
    }
    const thisPeer = new Peer();
    const my = ++session;
    peer = thisPeer;
    let opened = false;

    const timeout = () => {
      if (my !== session || thisPeer !== peer || ready) return;
      fail('Bağlantı zaman aşımına uğradı. Oda kodunu ve sunucunun hâlâ beklediğini kontrol et.');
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
        failJoin('Bu odaya bağlantı açılamadı. Tekrar dene.');
      }
    });

    thisPeer.on('error', (error) => {
      if (my !== session || thisPeer !== peer) return;
      if (error?.type === 'peer-unavailable') {
        failJoin('Oda kodu yanlış — bu kodla açık bir oda yok. Kodu kontrol edip tekrar dene.');
      } else if (!opened) {
        failJoin(`Eşleştirme servisine ulaşılamadı (${error?.type || 'ağ'}). İnternet bağlantını kontrol edip tekrar dene.`);
      } else if (error?.type === 'webrtc' || error?.type === 'network' || error?.type === 'socket-error') {
        failJoin('Bağlantı kurulamadı. Ağ WebRTC\'yi engelliyor olabilir veya sunucu odadan ayrılmış olabilir.');
      }
    });
  }

  function close() {
    teardown();
    role = null;
    code = null;
    ownHead = null;
    ownSeconds = CONFIG.match.durationSeconds;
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
    sendEmoji(index) {
      if (!ready) return false;
      const value = Number(index);
      if (!Number.isInteger(value) || value < 0 || value >= CONFIG.emojis.count) return false;
      return send({ t: 'emoji', index: value });
    },
  };
}
