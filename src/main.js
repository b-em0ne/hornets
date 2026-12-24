// Bootstrap: wires canvas, input, rules, loop and overlay together.
import { createAudio, soundCues } from './audio.js';
import { CONFIG, TITLE, normalizeMatchSeconds } from './config.js';
import { createBot } from './bot.js';
import { loadBarrierLayouts } from './barriers.js';
import { advance, createMatch, pauseMatch, resumeMatch } from './game.js';
import { DEFAULT_HEAD_ID, loadHeads } from './heads.js';
import { createKeyboardInput } from './input.js';
import {
  LEAGUE_STAGES,
  PLAYER_TEAM_ID,
  advanceLeagueRound,
  assignMatchMap,
  createLeague,
  createLeagueStore,
  getLeagueMatch,
  getNextPlayerMatch,
  getPlayerTeam,
  getRoundFixtures,
  getTeam,
  isPlayerOutOfTitleRace,
  isRoundComplete,
  loadLeagueMaps,
  loadLeagueTeams,
  recordPlayerResult,
  simulateRest,
  simulateRoundRest,
} from './league.js';
import { createBackgroundTimer, createFixedStepper } from './host-loop.js';
import { createLoop } from './loop.js';
import { DEFAULT_MAP_ID, MOBILE_MAPS } from './maps.js';
import { createOnline, isValidCode, normalizeCode } from './online.js';
import { createRenderer } from './render.js';
import { createTouchInput } from './touch.js';
import { createTournamentHost } from './tournament-host.js';
import { createTournamentNet } from './tournament-net.js';
import {
  TOURNAMENT_PHASES,
  advanceTournament,
  clearMatchBotControl,
  completeTournamentMatch,
  expireTournamentDisconnects,
  getTournamentPlayer,
  handleTournamentDisconnect,
  markMatchReady,
  resolveTournamentMapEntry,
  startTournament,
} from './tournament.js';
import { createUI } from './ui.js';

const STORAGE_KEY = 'hornets.device';
const HEADS_STORAGE_KEY = 'hornets.heads';
const DIFFICULTY_STORAGE_KEY = 'hornets.difficulty';
const MATCH_SECONDS_STORAGE_KEY = 'hornets.matchSeconds';
const TOURNAMENT_TOKEN_KEY = 'hornets.tournament.token';
const IDLE_INPUT = {
  left: false,
  right: false,
  jump: false,
  kick: false,
  fireShot: false,
};
const SNAPSHOT_MS = 1000 / CONFIG.online.snapshotHz;
const SNAPSHOT_EVERY_TICKS = Math.max(
  1,
  Math.round(CONFIG.loop.ticksPerSecond / CONFIG.online.snapshotHz),
);
const audio = createAudio();
const heads = await loadHeads();
await loadBarrierLayouts();
const [leagueTeams, leagueMaps] = await Promise.all([loadLeagueTeams(), loadLeagueMaps()]);
const leagueStore = createLeagueStore();
let league = leagueStore.load();

function detectDevice() {
  const touch = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
  const coarse = window.matchMedia ? window.matchMedia('(pointer: coarse)').matches : false;
  return touch || coarse ? 'mobile' : 'desktop';
}

function storedDevice() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'mobile' || value === 'desktop' ? value : null;
  } catch {
    return null;
  }
}

const detected = detectDevice();
let device = storedDevice();
let deviceScreen = device === null;
document.body.dataset.device = device || detected;

function storedHeadIndex(playerIndex, fallbackId) {
  try {
    const data = JSON.parse(localStorage.getItem(HEADS_STORAGE_KEY) || '{}');
    const id = data && data[playerIndex === 0 ? 'p1' : 'p2'];
    const found = heads.findIndex((head) => head.id === id);
    if (found >= 0) return found;
  } catch {
    // Private mode: fall through to the default.
  }
  const fallback = heads.findIndex((head) => head.id === fallbackId);
  return fallback >= 0 ? fallback : 0;
}

function storedMapIndex() {
  try {
    const data = JSON.parse(localStorage.getItem(HEADS_STORAGE_KEY) || '{}');
    const id = data && data.map;
    const found = MOBILE_MAPS.findIndex((map) => map.id === id);
    if (found >= 0) return found;
  } catch {
    // Private mode: default map.
  }
  return 0;
}

function storedDifficulty() {
  try {
    const value = localStorage.getItem(DIFFICULTY_STORAGE_KEY);
    if (value && CONFIG.bot.difficulties[value]) return value;
  } catch {
    // Private mode: default difficulty.
  }
  return CONFIG.bot.defaultDifficulty;
}

function storedMatchSeconds() {
  try {
    const value = localStorage.getItem(MATCH_SECONDS_STORAGE_KEY);
    if (value !== null) return normalizeMatchSeconds(value);
  } catch {
    // Private mode: default duration.
  }
  return CONFIG.match.durationSeconds;
}

function rememberDifficulty(value) {
  if (!CONFIG.bot.difficulties[value]) return;
  lastDifficulty = value;
  try {
    localStorage.setItem(DIFFICULTY_STORAGE_KEY, value);
  } catch {
    // Private mode: the choice simply is not remembered.
  }
}

function rememberMatchSeconds(value) {
  const seconds = normalizeMatchSeconds(value, matchSeconds);
  const changed = seconds !== matchSeconds;
  matchSeconds = seconds;
  try {
    localStorage.setItem(MATCH_SECONDS_STORAGE_KEY, String(seconds));
  } catch {
    // Private mode: the choice simply is not remembered.
  }
  if (changed && leagueScreen === 'fixture' && league) {
    prepareLeagueFixture();
  }
}

const canvas = document.getElementById('game');
const renderer = createRenderer(canvas, heads);
const input = createKeyboardInput(window);
const touch = createTouchInput(document.getElementById('touch-controls'));
const touchFireBtn = document.querySelector('.touch-fire');
const emojiLayerEl = document.getElementById('emoji-layer');
const emojiPickerEl = document.getElementById('emoji-picker');
const emojiBubbleEls = [
  document.getElementById('emoji-bubble-left'),
  document.getElementById('emoji-bubble-right'),
];
const emojiBubbleTimers = [0, 0];
let emojiUiKey = '';
let emojiActiveSide = 0;
let lastFireButtonState = '';

if (emojiPickerEl) {
  emojiPickerEl.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-emoji]');
    if (!button) return;
    sendLocalEmoji(Number(button.dataset.emoji));
  });
}

document.title = TITLE;
document.getElementById('menu-title').textContent = TITLE;

let prev = null;
let curr = createMatch();
let currentScreen;
let bot = null;
let lastMode = 'local';
let lastDifficulty = storedDifficulty();
let lastHeads = null;
let pickMode = null;
let pickDifficulty = lastDifficulty;
let picks = [storedHeadIndex(0, DEFAULT_HEAD_ID), storedHeadIndex(1, 'emre')];
let mapPick = storedMapIndex();
let mapScreen = false;
let lastMap = MOBILE_MAPS[mapPick]?.id || DEFAULT_MAP_ID;
let ready = [false, false];
let matchCount = 0;
let matchSeconds = storedMatchSeconds();
let onlineMatchSeconds = matchSeconds;
let pausedForPortrait = false;
let leagueScreen = null;
let leagueView = null;
let leagueMatch = null;
let leaguePenalty = null;

let online = null;
let onlineRole = null;
let onlineScreen = null;
let onlineCode = null;
let onlinePing = null;
let tournamentNet = null;
let tournamentHostSim = null;
let tournamentHostStepper = null;
let tournamentHostLoop = null;
let tournamentHostPaused = false;
let tournamentHostWarning = false;
let tournamentHostHiddenSince = 0;
let tournamentHostWarningTimer = 0;
let tournamentWakeLock = null;
let tournamentLiveMatches = [];
let tournamentHostLiveKey = '';
let tournamentPings = {};
let tournamentLocalPing = null;
let tournamentPausedByHost = false;
let tournamentF3Visible = false;
const tournamentRecentSnapshots = new Map();
let tournamentMatch = null;
let tournamentView = null;
let tournamentState = null;
let tournamentLocalId = null;
let tournamentPending = null;
let tournamentJoinHead = null;
let tournamentNotice = '';
let tournamentCopied = false;
let tournamentCopyTimer = 0;
let tournamentOpenMatchId = null;
let tournamentResultMatchId = null;
let tournamentLastRoundKey = '';
let tournamentTickAt = 0;
let fallbackTournamentToken = null;
let lastTournamentMapId = null;
let guestInMatch = false;
let hostSnapshotSeq = 0;
let snapshotTicks = 0;
let guestSnaps = [];
let guestLastSeq = -1;
let remoteInput = { ...IDLE_INPUT };
let remoteJumpLatch = false;
let remoteKickLatch = false;
let remoteFireLatch = false;
let lastSentGuestInput = null;
let rematchVotes = { host: false, guest: false };

const portraitQuery = window.matchMedia ? window.matchMedia('(orientation: portrait)') : null;

function chooseDevice(value) {
  const next = value === 'mobile' ? 'mobile' : 'desktop';
  const activeProfile = document.body.dataset.device === 'mobile' ? 'mobile' : 'desktop';
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Private mode: the choice simply is not remembered.
  }
  // Desktop and mobile have separate physics/art tuning; reload so modules are
  // re-evaluated with the selected profile.
  if (next !== activeProfile) {
    window.location.reload();
    return;
  }
  device = next;
  deviceScreen = false;
  document.body.dataset.device = device;
  ui.setDevice(device);
  renderer.resize();
  sync();
  updateOrientation();
}

const ui = createUI({
  onStart: openHeads,
  onRematch: requestRematch,
  onResume: resume,
  onMenu: toMenu,
  onChooseDevice: chooseDevice,
  onPickDifficulty: rememberDifficulty,
  onPickMatchSeconds: rememberMatchSeconds,
  onPickHead: (playerIndex, headIndex) => {
    if (!pickMode) return;
    const player = pickMode === 'local' ? playerIndex : 0;
    picks[player] = headIndex;
    ready[player] = false;
    refreshHeads();
  },
  onBack: closeHeads,
  onConfirmHeads: confirmHeads,
  onOnlineCreate: () => openHeads('online-create'),
  onOnlineJoin: () => openHeads('online-join'),
  onJoinSubmit: submitJoinCode,
  onJoinBack: closeOnlineUi,
  onOnlineCancel: closeOnlineUi,
  onPickMap: (index) => {
    if (!mapScreen) return;
    mapPick = index;
    refreshMap();
  },
  onMapBack: backFromMap,
  onConfirmMap: confirmMap,
  onLeagueAction: handleLeagueAction,
  onToggleSound: toggleSound,
  onTournamentCreate: openTournamentCreateChoice,
  onTournamentJoin: () => openHeads('tournament-join'),
  onTournamentAction: handleTournamentAction,
  heads,
  maps: MOBILE_MAPS,
});
ui.setSound(audio.isMuted());

online = createOnline({
  onRoomCode: handleRoomCode,
  onReady: handleOnlineReady,
  onError: handleOnlineError,
  onDisconnected: handleOnlineDisconnected,
  onSnapshot: handleSnapshot,
  onRemoteInput: handleRemoteInput,
  onPing: handlePing,
  onRemoteRematch: handleRemoteRematch,
  onEmoji: handleOnlineEmoji,
});

function myHeadId() {
  return heads[picks[0]]?.id || DEFAULT_HEAD_ID;
}

function toggleSound() {
  audio.setMuted(!audio.isMuted());
  ui.setSound(audio.isMuted());
}

function playSounds(before, after) {
  for (const cue of soundCues(before, after)) audio.play(cue);
}

function unlockAudio() {
  audio.unlock();
}
window.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true });
window.addEventListener('touchstart', unlockAudio, { capture: true, passive: true });
window.addEventListener('keydown', unlockAudio, { capture: true });

function validHeadId(id) {
  return heads.find((head) => head.id === id)?.id || DEFAULT_HEAD_ID;
}

function updateOnlineHud() {
  ui.setOnlineHud({
    visible: Boolean(onlineRole),
    code: onlineCode,
    ping: onlinePing,
  });
}

function showOnline(info) {
  onlineScreen = { kind: 'online', ...info };
  ui.setOnline(onlineScreen);
  updateOnlineHud();
  sync();
}

function resetOnlineState() {
  if (online) online.close();
  onlineRole = null;
  onlineScreen = null;
  onlineCode = null;
  onlinePing = null;
  guestInMatch = false;
  guestSnaps = [];
  guestLastSeq = -1;
  hostSnapshotSeq = 0;
  snapshotTicks = 0;
  remoteInput = { ...IDLE_INPUT };
  remoteJumpLatch = false;
  remoteKickLatch = false;
  remoteFireLatch = false;
  lastSentGuestInput = null;
  rematchVotes = { host: false, guest: false };
  onlineMatchSeconds = matchSeconds;
  ui.setJoinError('');
  updateOnlineHud();
}

function createTournamentToken() {
  const bytes = new Uint8Array(12);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return `trn-${Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')}`;
}

function getTournamentToken() {
  try {
    let token = sessionStorage.getItem(TOURNAMENT_TOKEN_KEY);
    if (!token) {
      token = createTournamentToken();
      sessionStorage.setItem(TOURNAMENT_TOKEN_KEY, token);
    }
    return token;
  } catch {
    if (!fallbackTournamentToken) fallbackTournamentToken = createTournamentToken();
    return fallbackTournamentToken;
  }
}

function setTournamentView(view) {
  tournamentView = view;
  ui.setTournament(view);
  sync();
}

function stopTournamentHostRuntime() {
  if (tournamentHostLoop) {
    try {
      tournamentHostLoop.stop();
    } catch {
      // already stopped
    }
    tournamentHostLoop = null;
  }
  tournamentHostStepper = null;
  if (tournamentHostSim) {
    try {
      tournamentHostSim.clear();
    } catch {
      // already cleared
    }
    tournamentHostSim = null;
  }
  if (tournamentHostWarningTimer) clearTimeout(tournamentHostWarningTimer);
  tournamentHostWarningTimer = 0;
  tournamentHostPaused = false;
  tournamentHostWarning = false;
  tournamentHostHiddenSince = 0;
  tournamentPausedByHost = false;
  tournamentLiveMatches = [];
  tournamentHostLiveKey = '';
  tournamentPings = {};
  tournamentLocalPing = null;
  tournamentRecentSnapshots.clear();
  releaseTournamentWakeLock();
}

function resetTournamentState() {
  if (tournamentCopyTimer) clearTimeout(tournamentCopyTimer);
  tournamentCopyTimer = 0;
  stopTournamentHostRuntime();
  const net = tournamentNet;
  tournamentNet = null;
  if (net) {
    try {
      net.close();
    } catch {
      // Already closed.
    }
  }
  tournamentMatch = null;
  tournamentView = null;
  tournamentState = null;
  tournamentLocalId = null;
  tournamentPending = null;
  tournamentJoinHead = null;
  tournamentNotice = '';
  tournamentCopied = false;
  tournamentOpenMatchId = null;
  tournamentResultMatchId = null;
  tournamentLastRoundKey = '';
  tournamentTickAt = 0;
  ui.setTournament(null);
  ui.setTournamentBanner('');
  ui.setTournamentF3(null);
}

function bracketView(extra = {}) {
  return {
    kind: 'bracket',
    state: tournamentState,
    localId: tournamentLocalId,
    notice: tournamentNotice,
    hostView: Boolean(tournamentNet?.isHost()),
    liveMatches: tournamentLiveMatches,
    pings: tournamentPings,
    paused: tournamentHostPaused,
    ...extra,
  };
}

function refreshTournamentView() {
  if (!tournamentState || !tournamentLocalId) return;
  if (tournamentMatch) return;
  if (tournamentState.phase === TOURNAMENT_PHASES.LOBBY) {
    setTournamentView({
      kind: 'lobby',
      state: tournamentState,
      localId: tournamentLocalId,
      copied: tournamentCopied,
      notice: tournamentNotice,
      hostView: Boolean(tournamentNet?.isHost()),
    });
    return;
  }
  if (tournamentState.phase === TOURNAMENT_PHASES.ROUND) {
    if (tournamentResultMatchId) {
      const resultMatch = tournamentState.matches?.find(
        (match) => match.id === tournamentResultMatchId,
      );
      if (resultMatch && resultMatch.status === 'done') {
        setTournamentView({
          kind: 'result',
          state: tournamentState,
          localId: tournamentLocalId,
          matchId: resultMatch.id,
        });
        return;
      }
      setTournamentView({
        kind: 'waiting',
        eyebrow: 'Turnuva',
        title: 'Sonuç Bekleniyor...',
        message: 'Ev sahibi maç sonucunu kaydediyor...',
      });
      return;
    }
    if (tournamentOpenMatchId) {
      const openMatch = tournamentState.matches?.find((match) => match.id === tournamentOpenMatchId);
      const isParticipant =
        openMatch && (openMatch.homeId === tournamentLocalId || openMatch.awayId === tournamentLocalId);
      if (openMatch && openMatch.status === 'waiting' && isParticipant) {
        setTournamentView({
          kind: 'intro',
          state: tournamentState,
          localId: tournamentLocalId,
          matchId: openMatch.id,
        });
        return;
      }
      tournamentOpenMatchId = null;
    }
    setTournamentView(bracketView());
    return;
  }
  if (tournamentState.phase === TOURNAMENT_PHASES.COMPLETE) {
    if (tournamentResultMatchId) {
      const resultMatch = tournamentState.matches?.find(
        (match) => match.id === tournamentResultMatchId,
      );
      if (resultMatch && resultMatch.status === 'done') {
        setTournamentView({
          kind: 'result',
          state: tournamentState,
          localId: tournamentLocalId,
          matchId: resultMatch.id,
        });
        return;
      }
    }
    setTournamentView({
      kind: 'podium',
      state: tournamentState,
      localId: tournamentLocalId,
    });
    return;
  }
  setTournamentView({
    kind: 'message',
    eyebrow: 'Turnuva',
    title: 'Turnuva İptal Edildi',
    message: 'Ev sahibi turnuvayı iptal etti.',
    actionLabel: 'Ana Menü',
  });
}

function ensureTournamentNet() {
  if (tournamentNet) {
    try {
      tournamentNet.close();
    } catch {
      // Already closed.
    }
  }
  tournamentNet = createTournamentNet({
    handlers: {
      onState(state, localId) {
        handleTournamentStateUpdate(state, localId);
      },
      onError(message, reason) {
        tournamentState = null;
        tournamentLocalId = null;
        if (reason === 'peer-unavailable' || reason === 'invalid-code') {
          const pending = tournamentPending;
          const code = pending?.code || '';
          const head = tournamentJoinHead || pending?.head || null;
          tournamentJoinHead = head;
          tournamentPending = { kind: 'join-form', head };
          setTournamentView({ kind: 'join', code, error: message });
          return;
        }
        const retryBlocked = [
          'full',
          'version',
          'started',
          'duplicate',
          'expired',
          'not-ready',
          'already-connected',
        ].includes(reason);
        setTournamentView({
          kind: 'error',
          title: reason === 'timeout' ? 'Bağlantı Zaman Aşımı' : 'Bağlanamadı',
          message,
          retryable: Boolean(tournamentPending) && !retryBlocked,
          cancelLabel: 'Ana Menü',
        });
      },
      onClosed(message, reason) {
        stopTournamentHostRuntime();
        tournamentState = null;
        tournamentLocalId = null;
        tournamentMatch = null;
        bot = null;
        prev = null;
        ui.setTournamentBanner('');
        ui.setTournamentF3(null);
        setTournamentView({
          kind: 'message',
          eyebrow: 'Turnuva',
          title: 'Turnuva İptal Edildi',
          message:
            reason === 'cancelled'
              ? 'Ev sahibi turnuvayı iptal etti.'
              : 'Ev sahibinin bağlantısı kesildiği için turnuva iptal edildi. Ev sahibi olmadan turnuva devam edemez.',
          actionLabel: 'Ana Menü',
        });
      },
      onNotice(message) {
        tournamentNotice = message;
        refreshTournamentView();
      },
      onClientMessage(playerId, data) {
        handleTournamentClientMessage(playerId, data);
      },
      onHostMessage(data) {
        handleTournamentHostMessage(data);
      },
      onFastMessage(playerId, data) {
        handleTournamentHostFastMessage(playerId, data);
      },
      onHostFastMessage(data) {
        handleTournamentClientFastMessage(data);
      },
      onPlayerPing(playerId, ping) {
        handleTournamentPlayerPing(playerId, ping);
      },
      onPing(ping) {
        handleTournamentLocalPing(ping);
      },
      onPlayerDisconnect(playerId) {
        handleHostPlayerDisconnect(playerId);
      },
      onPlayerReconnected(playerId, events) {
        handleHostPlayerReconnected(playerId, events);
      },
    },
  });
  return tournamentNet;
}

function startTournamentCreateConnection(head, dedicatedHost = false) {
  tournamentPending = { kind: 'create', head: head || null, dedicatedHost: Boolean(dedicatedHost) };
  const net = ensureTournamentNet();
  setTournamentView({
    kind: 'connecting',
    title: dedicatedHost ? 'Sadece Ev Sahibi' : 'Turnuva Kur',
    message: dedicatedHost
      ? 'Dedicated host odası oluşturuluyor...'
      : 'Turnuva odası oluşturuluyor...',
    retryable: true,
    cancelLabel: 'İptal',
  });
  net.hostRoom({
    token: getTournamentToken(),
    head: head || DEFAULT_HEAD_ID,
    name: head ? tournamentHeadName(head) : '',
    dedicatedHost: Boolean(dedicatedHost),
    matchSeconds: CONFIG.tournament.tournamentMatchSeconds,
  });
}

function openTournamentCreateFromHead(head) {
  resetTournamentState();
  startTournamentCreateConnection(head, false);
}

function openTournamentCreateChoice() {
  if (curr.phase !== 'menu' && curr.phase !== 'gameover') return;
  resetTournamentState();
  releaseInputs();
  setTournamentView({
    kind: 'host-choice',
    phoneDefault: device === 'mobile',
  });
}

function openTournamentHostOnly() {
  resetTournamentState();
  startTournamentCreateConnection(null, true);
}

function openTournamentJoinForm(head) {
  resetTournamentState();
  tournamentJoinHead = head || heads[picks[0]]?.id || DEFAULT_HEAD_ID;
  tournamentPending = { kind: 'join-form', head: tournamentJoinHead };
  tournamentView = { kind: 'join', code: '', error: '' };
  ui.setTournament(tournamentView);
  sync();
}

function startTournamentJoin(rawCode, head) {
  const code = normalizeCode(rawCode);
  if (!isValidCode(code)) {
    setTournamentView({
      kind: 'join',
      code,
      error: `Geçerli bir ${CONFIG.online.roomCodeLength} karakterli turnuva kodu gir.`,
    });
    return;
  }
  tournamentPending = { kind: 'join', head: head || tournamentJoinHead, code };
  const net = ensureTournamentNet();
  setTournamentView({
    kind: 'connecting',
    title: 'Turnuvaya Katıl',
    code,
    message: 'Turnuva odasına bağlanılıyor...',
    retryable: true,
    cancelLabel: 'İptal',
  });
  net.joinRoom({
    code,
    token: getTournamentToken(),
    head: head || tournamentJoinHead,
    name: tournamentHeadName(head || tournamentJoinHead),
  });
}

function exitTournamentToMenu() {
  if (tournamentNet) {
    try {
      tournamentNet.leave();
    } catch {
      // Already closed.
    }
  }
  resetTournamentState();
  toMenu();
}

async function copyTournamentCode() {
  const code = tournamentState?.code || tournamentNet?.getCode();
  if (!code) return;
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(code);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (!copied) {
    try {
      const area = document.createElement('textarea');
      area.value = code;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      copied = document.execCommand('copy');
      area.remove();
    } catch {
      copied = false;
    }
  }
  if (!copied) {
    tournamentNotice = `Kod: ${code}`;
    refreshTournamentView();
    return;
  }
  tournamentNotice = '';
  tournamentCopied = true;
  refreshTournamentView();
  if (tournamentCopyTimer) clearTimeout(tournamentCopyTimer);
  tournamentCopyTimer = setTimeout(() => {
    tournamentCopyTimer = 0;
    tournamentCopied = false;
    if (tournamentView?.kind === 'lobby') refreshTournamentView();
  }, 1600);
}

function handleTournamentAction(action, arg = null, input = '') {
  switch (action) {
    case 'join-submit':
      startTournamentJoin(input, tournamentJoinHead);
      break;
    case 'join-back':
    case 'cancel':
    case 'menu':
    case 'leave':
      exitTournamentToMenu();
      break;
    case 'host-choice-play':
      tournamentView = null;
      ui.setTournament(null);
      openHeads('tournament-create');
      break;
    case 'host-choice-only':
      openTournamentHostOnly();
      break;
    case 'host-choice-back':
      exitTournamentToMenu();
      break;
    case 'toggle-pause': {
      if (!tournamentNet?.isHost() || !tournamentState) break;
      if (tournamentState.phase !== TOURNAMENT_PHASES.ROUND) break;
      tournamentHostPaused = !tournamentHostPaused;
      tournamentHostSim?.setPaused(tournamentHostPaused);
      tournamentNet.sendToAllJoined({ t: 'host-paused', paused: tournamentHostPaused });
      updateTournamentBanner();
      refreshTournamentView();
      break;
    }
    case 'retry': {
      const pending = tournamentPending;
      if (!pending) {
        exitTournamentToMenu();
      } else if (pending.kind === 'create') {
        startTournamentCreateConnection(pending.head, Boolean(pending.dedicatedHost));
      } else if (pending.kind === 'join') {
        startTournamentJoin(pending.code, pending.head);
      } else {
        openTournamentJoinForm(pending.head);
      }
      break;
    }
    case 'copy-code':
      copyTournamentCode();
      break;
    case 'set-difficulty':
      if (tournamentNet?.isHost()) tournamentNet.setBotDifficulty(arg);
      break;
    case 'set-match-seconds':
      if (tournamentNet?.isHost()) tournamentNet.setMatchSeconds(Number(arg));
      break;
    case 'toggle-ready': {
      if (!tournamentNet || !tournamentState) break;
      const local = tournamentState.players.find((player) => player.id === tournamentLocalId);
      if (local) tournamentNet.setReady(!local.ready);
      break;
    }
    case 'start': {
      if (!tournamentNet?.isHost() || !tournamentState) break;
      const result = startTournament(tournamentState, Date.now(), {
        heads: heads.map((head) => head.id),
      });
      if (!result.ok) {
        tournamentNotice = 'Turnuvayı başlatmak için en az 2 oyuncu hazır olmalı.';
        refreshTournamentView();
        break;
      }
      tournamentNotice = '';
      tournamentOpenMatchId = null;
      tournamentResultMatchId = null;
      tournamentLastRoundKey = '';
      tournamentTickAt = 0;
      hostCommitTournamentResult(result);
      break;
    }
    case 'open-match':
      if (arg) {
        tournamentOpenMatchId = arg;
        refreshTournamentView();
      }
      break;
    case 'close-intro':
      tournamentOpenMatchId = null;
      refreshTournamentView();
      break;
    case 'match-ready':
      if (arg) {
        if (tournamentNet?.isHost()) {
          handleTournamentClientMessage(tournamentLocalId, {
            t: 'match-ready',
            matchId: arg,
          });
        } else {
          tournamentNet?.sendRequest({ t: 'match-ready', matchId: arg });
        }
      }
      break;
    case 'dismiss-result':
      tournamentResultMatchId = null;
      refreshTournamentView();
      break;
    default:
      break;
  }
}

function tournamentPlayerById(id) {
  return (tournamentState?.players || []).find((player) => player.id === id) || null;
}

function tournamentHeadName(headId) {
  return heads.find((head) => head.id === headId)?.name || headId || DEFAULT_HEAD_ID;
}

function tournamentMapPool() {
  return Array.isArray(leagueMaps) && leagueMaps.length
    ? leagueMaps
    : [{ id: DEFAULT_MAP_ID, name: 'Klasik Arena', background: null, barrierLayout: 'none' }];
}

function resolveTournamentMap(mapId) {
  return resolveTournamentMapEntry(mapId, tournamentMapPool());
}

function chooseTournamentMapId() {
  const pool = tournamentMapPool();
  if (pool.length <= 1) return pool[0].id;
  let choice = pool[Math.floor(Math.random() * pool.length)].id;
  for (let attempt = 0; attempt < 5 && choice === lastTournamentMapId; attempt += 1) {
    choice = pool[Math.floor(Math.random() * pool.length)].id;
  }
  lastTournamentMapId = choice;
  return choice;
}

function tournamentSeed() {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

function tournamentGameState({
  mode,
  heads: gameHeads,
  teamNames,
  map,
  botDifficulty,
  seed,
  matchSeconds = CONFIG.tournament.tournamentMatchSeconds,
}) {
  const tps = CONFIG.loop.ticksPerSecond;
  return createMatch({
    phase: 'kickoff',
    mode,
    botDifficulty: botDifficulty || null,
    heads: gameHeads,
    teamNames: teamNames || null,
    map: map.id,
    mapName: map.name,
    background: map.background || null,
    barrierLayout: map.barrierLayout || 'none',
    barrierLocked: true,
    seed,
    durationTicks: Math.max(1, Math.round(matchSeconds * tps)),
    goldenGoalEnabled: true,
    goldenGoalLimitTicks: Math.max(
      1,
      Math.round(CONFIG.tournament.knockoutGoldenGoalSeconds * tps),
    ),
  });
}

// ------------------------------------------------------- host central runtime
const HOST_BACKGROUND_MESSAGE = 'Host window is in the background, the game may lag.';

async function requestTournamentWakeLock() {
  if (!tournamentNet?.isHost()) return;
  if (typeof navigator === 'undefined' || !navigator.wakeLock) return;
  if (tournamentWakeLock || document.hidden) return;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    tournamentWakeLock = sentinel;
    sentinel.addEventListener?.('release', () => {
      if (tournamentWakeLock === sentinel) tournamentWakeLock = null;
    });
  } catch {
    tournamentWakeLock = null;
  }
}

function releaseTournamentWakeLock() {
  if (!tournamentWakeLock) return;
  try {
    tournamentWakeLock.release();
  } catch {
    // already released
  }
  tournamentWakeLock = null;
}

function ensureTournamentHostRuntime() {
  if (!tournamentNet?.isHost()) return;
  if (!tournamentHostSim) {
    tournamentHostSim = createTournamentHost({
      maps: tournamentMapPool(),
      localPlayerId: tournamentLocalId,
      random: Math.random,
      maxParallel: CONFIG.tournament.maxParallelMatches,
      snapshotHz: CONFIG.tournament.matchSnapshotHz,
      hostViewHz: CONFIG.tournament.hostViewHz,
      sendSnapshot(playerId, data) {
        tournamentNet?.sendFastToPlayer(playerId, data);
      },
      onMatchStart: handleHostSimMatchStart,
      onMatchGoal: handleHostSimGoal,
      onMatchFinished: handleHostSimFinished,
      onHandback: handleHostSimHandback,
      onLiveUpdate: handleHostSimLiveUpdate,
    });
    if (tournamentState) tournamentHostSim.setState(tournamentState);
  }
  if (!tournamentHostLoop) {
    tournamentHostStepper = createFixedStepper({
      hz: CONFIG.tournament.hostLoopHz,
      maxCatchUpTicks: CONFIG.tournament.hostCatchUpMaxTicks,
      onTick: hostSimulationTick,
    });
    tournamentHostLoop = createBackgroundTimer(
      () => tournamentHostStepper?.tick(),
      CONFIG.tournament.hostClockIntervalMs,
    );
    requestTournamentWakeLock();
  }
}

function sendHostMatchStart(playerId, event) {
  tournamentNet?.sendToPlayer(playerId, {
    t: 'match-start',
    mode: 'client',
    matchId: event.matchId,
    mapId: event.mapId,
    matchSeconds: event.matchSeconds,
    homeId: event.homeId,
    awayId: event.awayId,
  });
}

function handleHostSimMatchStart(event) {
  for (const playerId of event.activeHumanIds || []) {
    if (playerId === tournamentLocalId) continue;
    sendHostMatchStart(playerId, event);
  }
  if ((event.activeHumanIds || []).includes(tournamentLocalId)) {
    const runtime = tournamentHostSim?.getRuntime(event.matchId);
    if (runtime?.game) {
      prev = runtime.game;
      curr = runtime.game;
    }
    tournamentOpenMatchId = null;
    tournamentResultMatchId = null;
    tournamentView = null;
    bot = null;
    tournamentMatch = {
      mode: 'host',
      matchId: event.matchId,
      mapId: event.mapId,
      homeId: event.homeId,
      awayId: event.awayId,
    };
    ui.setTournament(null);
    sync();
  }
  refreshTournamentView();
}

function handleHostSimGoal(event) {
  const match = tournamentState?.matches?.find((item) => item.id === event.matchId);
  if (!match) return;
  for (const playerId of [match.homeId, match.awayId]) {
    if (!playerId || playerId === tournamentLocalId) continue;
    const player = tournamentPlayerById(playerId);
    if (!player || player.isBot) continue;
    tournamentNet?.sendToPlayer(playerId, {
      t: 'match-event',
      kind: 'goal',
      matchId: event.matchId,
      score: event.score,
      scorer: event.scorer,
      timeLeft: event.timeLeft,
    });
  }
}

function handleHostSimHandback(event) {
  const cleared = clearMatchBotControl(tournamentState, event.matchId, event.playerId);
  if (cleared.ok && cleared.state !== tournamentState) {
    hostCommitTournamentResult({ ok: true, state: cleared.state, events: [] });
  }
  sendHostMatchStart(event.playerId, event);
}

function handleHostSimLiveUpdate(list) {
  const key = JSON.stringify(list);
  if (key === tournamentHostLiveKey) return;
  tournamentHostLiveKey = key;
  tournamentLiveMatches = Array.isArray(list) ? list : [];
  tournamentNet?.sendToAllJoined({ t: 'live', matches: tournamentLiveMatches });
  if (!tournamentMatch) refreshTournamentView();
}

function handleHostSimFinished(event) {
  const participants = event.humanIds || [];
  const hostLocal = participants.includes(tournamentLocalId);
  if (tournamentMatch?.matchId === event.matchId) {
    tournamentMatch = null;
    bot = null;
    prev = null;
  }
  if (hostLocal) tournamentResultMatchId = event.matchId;
  const result = completeTournamentMatch(
    tournamentState,
    event.matchId,
    event.score,
    Date.now(),
  );
  if (result.ok) {
    hostCommitTournamentResult(result);
  } else {
    console.warn(`[hornets] tournament match result rejected: ${result.error}`);
  }
  for (const playerId of participants) {
    if (playerId === tournamentLocalId) continue;
    tournamentNet?.sendToPlayer(playerId, {
      t: 'match-end',
      matchId: event.matchId,
      score: event.score,
    });
  }
  refreshTournamentView();
  sync();
}

function hostSimulationTick() {
  checkHostHiddenWarning();
  if (!tournamentNet?.isHost()) return;
  const now = Date.now();
  if (tournamentState?.phase === TOURNAMENT_PHASES.ROUND && now >= tournamentTickAt) {
    tournamentTickAt = now + 250;
    hostTickTournament(now);
  }
  if (!tournamentHostSim || !tournamentState || tournamentState.phase !== TOURNAMENT_PHASES.ROUND) {
    return;
  }
  tournamentHostSim.setState(tournamentState);
  const local = tournamentPlayerById(tournamentLocalId);
  if (local && !local.isBot && !tournamentState.settings?.dedicatedHost) {
    const inputs = readInputs();
    tournamentHostSim.setLocalInput(tournamentLocalId, inputs[0]);
  }
  if (tournamentHostPaused) return;
  tournamentHostSim.tick();
  const localRun = tournamentHostSim.getLocalRuntime(tournamentLocalId);
  if (localRun && tournamentMatch?.matchId === localRun.matchId) {
    const before = curr;
    prev = before;
    curr = localRun.game;
    playSounds(before, curr);
  }
}

function checkHostHiddenWarning() {
  if (!tournamentNet?.isHost() || !tournamentState) return;
  const hidden = typeof document !== 'undefined' && document.hidden;
  if (hidden) {
    if (!tournamentHostHiddenSince) tournamentHostHiddenSince = Date.now();
    if (
      !tournamentHostWarning &&
      Date.now() - tournamentHostHiddenSince >=
        CONFIG.tournament.hostHiddenWarningSeconds * 1000
    ) {
      tournamentHostWarning = true;
      tournamentNet?.sendToAllJoined({
        t: 'host-warning',
        warning: true,
        message: HOST_BACKGROUND_MESSAGE,
      });
      updateTournamentBanner();
    }
  } else if (tournamentHostWarning) {
    clearHostHiddenWarning();
  }
}

function clearHostHiddenWarning() {
  tournamentHostHiddenSince = 0;
  if (!tournamentHostWarning) return;
  tournamentHostWarning = false;
  tournamentNet?.sendToAllJoined({ t: 'host-warning', warning: false });
  updateTournamentBanner();
}

function updateTournamentBanner() {
  if (!tournamentNet) {
    ui.setTournamentBanner('');
    return;
  }
  let message = '';
  if (tournamentHostWarning) message = HOST_BACKGROUND_MESSAGE;
  else if (tournamentHostPaused || tournamentPausedByHost) {
    message = 'Ev sahibi maçları duraklattı.';
  } else {
    const ping = tournamentNet.isHost() ? 0 : tournamentLocalPing;
    if (ping != null && ping > CONFIG.tournament.weakPingMs) {
      message = `Zayıf bağlantı: ${ping} ms`;
    }
  }
  ui.setTournamentBanner(message);
  updateTournamentF3();
}

function updateTournamentF3() {
  if (!tournamentF3Visible || !tournamentNet) {
    ui.setTournamentF3(null);
    return;
  }
  const host = tournamentNet.isHost();
  const ping = host ? 0 : tournamentLocalPing;
  ui.setTournamentF3({
    visible: true,
    host,
    ping,
    weak: !host && ping != null && ping > CONFIG.tournament.weakPingMs,
    weakLimit: CONFIG.tournament.weakPingMs,
  });
}

function handleTournamentLocalPing(ping) {
  tournamentLocalPing = Math.max(0, Math.round(Number(ping) || 0));
  updateTournamentF3();
  updateTournamentBanner();
}

function handleTournamentPlayerPing(playerId, ping) {
  tournamentPings = { ...tournamentPings, [playerId]: Math.max(0, Math.round(Number(ping) || 0)) };
  if (!tournamentMatch) refreshTournamentView();
}

function handleTournamentHostFastMessage(playerId, data) {
  if (!data || !tournamentState) return;
  if (data.t === 'input') {
    if (!tournamentHostSim || tournamentState.phase !== TOURNAMENT_PHASES.ROUND) return;
    tournamentHostSim.setInput(data.matchId, playerId, data.input, data.seq);
    return;
  }
  if (data.t === 'emoji' && tournamentState.phase === TOURNAMENT_PHASES.ROUND) {
    const value = normalizeEmojiIndex(data.index);
    if (value === null) return;
    const match = tournamentState.matches?.find((item) => item.id === data.matchId);
    if (!match || (match.homeId !== playerId && match.awayId !== playerId)) return;
    const opponentId = match.homeId === playerId ? match.awayId : match.homeId;
    if (opponentId === tournamentLocalId) {
      if (!isEmojiMatchActive()) return;
      const senderSide = match.homeId === playerId ? 0 : 1;
      showEmojiBubble(senderSide, value);
      return;
    }
    const opponent = tournamentPlayerById(opponentId);
    if (opponent && !opponent.isBot && !opponent.away) {
      tournamentNet?.sendFastToPlayer(opponentId, {
        t: 'emoji',
        matchId: data.matchId,
        index: value,
      });
    }
  }
}

function handleTournamentClientFastMessage(data) {
  if (!data || typeof data !== 'object') return;
  if (data.t === 'emoji') {
    if (!tournamentMatch || tournamentMatch.mode !== 'client') return;
    if (data.matchId !== tournamentMatch.matchId) return;
    const value = normalizeEmojiIndex(data.index);
    if (value === null || !isEmojiMatchActive()) return;
    const senderSide = tournamentMatch.homeId === tournamentLocalId ? 1 : 0;
    showEmojiBubble(senderSide, value);
    return;
  }
  if (data.t !== 'snap') return;
  tournamentRecentSnapshots.set(data.matchId, data);
  if (tournamentRecentSnapshots.size > 8) {
    const oldest = tournamentRecentSnapshots.keys().next().value;
    tournamentRecentSnapshots.delete(oldest);
  }
  if (tournamentMatch?.mode === 'client' && tournamentMatch.matchId === data.matchId) {
    applyTournamentClientSnapshot(data);
  }
}

function handleTournamentStateUpdate(state, localId) {
  if (!state || !localId) return;
  tournamentState = state;
  tournamentLocalId = localId;
  if (state.phase !== TOURNAMENT_PHASES.LOBBY) tournamentPending = null;
  if (tournamentNet?.isHost()) {
    ensureTournamentHostRuntime();
    tournamentHostSim?.setState(state);
  }
  if (state.phase === TOURNAMENT_PHASES.ROUND) {
    const key = `${state.roundIndex}:${state.rounds?.length || 0}:${state.matches?.length || 0}`;
    tournamentLastRoundKey = key;
    if (tournamentMatch?.matchId) {
      const match = state.matches?.find((item) => item.id === tournamentMatch.matchId);
      if (match && match.status === 'done') {
        tournamentResultMatchId = match.id;
        tournamentOpenMatchId = null;
        tournamentMatch = null;
        bot = null;
        prev = null;
      }
    }
  }
  refreshTournamentView();
}

function processTournamentEvents(events = []) {
  for (const event of events) {
    if (!event || typeof event !== 'object') continue;
    if (event.type === 'warning') {
      console.warn(`[hornets] ${event.message}`);
      continue;
    }
    if (event.type === 'start-match') {
      ensureTournamentHostRuntime();
      tournamentHostSim?.scheduleMatch(tournamentState, event.matchId);
      continue;
    }
    if (event.type === 'replace-with-bot') {
      tournamentHostSim?.replaceWithBot(event.matchId, event.playerId, event.botDifficulty);
      continue;
    }
    if (event.type === 'handback-pending') {
      tournamentHostSim?.queueHandback(event.matchId, event.playerId);
    }
  }
}

function hostCommitTournamentResult(result) {
  if (!result) return false;
  if (!result.ok) {
    if (result.error) console.warn(`[hornets] tournament action rejected: ${result.error}`);
    return false;
  }
  if (tournamentNet) tournamentNet.commitState(result.state);
  processTournamentEvents(result.events || []);
  refreshTournamentView();
  return true;
}

function hostTickTournament(now = Date.now()) {
  if (!tournamentNet?.isHost() || !tournamentState) return;
  if (tournamentState.phase !== TOURNAMENT_PHASES.ROUND) return;
  const expired = expireTournamentDisconnects(tournamentState, now);
  if (expired.state !== tournamentState) {
    hostCommitTournamentResult(expired);
  }
  const result = advanceTournament(tournamentState, now);
  if (result.state !== tournamentState) hostCommitTournamentResult(result);
}

function handleHostPlayerDisconnect(playerId) {
  if (!tournamentNet?.isHost() || !tournamentState) return;
  const result = handleTournamentDisconnect(tournamentState, playerId, Date.now());
  hostCommitTournamentResult(result);
}

function handleHostPlayerReconnected(playerId, events = []) {
  if (!tournamentNet?.isHost()) return;
  processTournamentEvents(events);
}

function handleTournamentClientMessage(playerId, data) {
  if (!tournamentNet?.isHost() || !tournamentState || !data || typeof data !== 'object') return;
  if (data.t === 'match-ready') {
    const result = markMatchReady(tournamentState, data.matchId, playerId, Date.now());
    hostCommitTournamentResult(result);
  }
}

function handleTournamentHostMessage(data) {
  if (!data || typeof data !== 'object') return;
  switch (data.t) {
    case 'match-start':
      startTournamentClientMatch(data);
      break;
    case 'match-end':
      handleTournamentClientMatchEnd(data);
      break;
    case 'match-event':
      // Reliable goal/event signal; snapshots carry the playable state.
      break;
    case 'live':
      tournamentLiveMatches = Array.isArray(data.matches) ? data.matches : [];
      if (!tournamentMatch) refreshTournamentView();
      break;
    case 'host-paused':
      tournamentPausedByHost = Boolean(data.paused);
      updateTournamentBanner();
      refreshTournamentView();
      break;
    case 'host-warning':
      tournamentHostWarning = Boolean(data.warning);
      updateTournamentBanner();
      break;
    case 'notice':
      tournamentNotice = data.message || '';
      refreshTournamentView();
      break;
    default:
      break;
  }
}

function startTournamentClientMatch(message) {
  if (!tournamentState || !message?.matchId) return;
  const match = tournamentState.matches?.find((item) => item.id === message.matchId);
  const homeId = message.homeId || match?.homeId;
  const awayId = message.awayId || match?.awayId;
  const home = tournamentPlayerById(homeId);
  const away = tournamentPlayerById(awayId);
  const map = resolveTournamentMap(message.mapId || match?.mapId);
  const matchSeconds = message.matchSeconds || tournamentState.settings.matchSeconds;
  const game = tournamentGameState({
    mode: 'online',
    heads: [home?.head || DEFAULT_HEAD_ID, away?.head || DEFAULT_HEAD_ID],
    teamNames: [home?.name || 'Ev', away?.name || 'Deplasman'],
    map,
    seed: 0,
    matchSeconds,
  });
  tournamentMatch = {
    mode: 'client',
    matchId: message.matchId,
    mapId: map.id,
    map,
    homeId,
    awayId,
    inputSeq: 0,
    guestSnaps: [],
    lastSeq: -1,
  };
  tournamentOpenMatchId = null;
  tournamentResultMatchId = null;
  tournamentView = null;
  bot = null;
  prev = game;
  curr = game;
  input.clear();
  touch.clear();
  ui.setTournament(null);
  sync();
  const recent = tournamentRecentSnapshots.get(message.matchId);
  if (recent) applyTournamentClientSnapshot(recent);
}

function applyTournamentClientSnapshot(data) {
  const ctx = tournamentMatch;
  if (!ctx || ctx.mode !== 'client' || data.matchId !== ctx.matchId) return;
  if (!Number.isInteger(data.seq) || data.seq <= ctx.lastSeq) return;
  if (!data.state || typeof data.state !== 'object') return;
  ctx.lastSeq = data.seq;
  const snapshot = { seq: data.seq, state: data.state, t: performance.now() };
  ctx.guestSnaps.push(snapshot);
  if (ctx.guestSnaps.length > 10) ctx.guestSnaps.shift();
  const before = curr;
  curr = data.state;
  prev = data.state;
  playSounds(before, data.state);
}

function handleTournamentClientMatchEnd(data) {
  if (tournamentMatch?.matchId === data.matchId) {
    tournamentMatch = null;
    bot = null;
    prev = null;
  }
  tournamentResultMatchId = data.matchId;
  tournamentOpenMatchId = null;
  refreshTournamentView();
  sync();
}

function stepTournamentMatch() {
  const ctx = tournamentMatch;
  if (!ctx) return;
  if (ctx.mode !== 'client') return;
  const inputs = readInputs();
  ctx.inputSeq += 1;
  tournamentNet?.sendFast({
    t: 'input',
    matchId: ctx.matchId,
    seq: ctx.inputSeq,
    input: inputs[0],
  });
}

function closeOnlineUi() {
  resetOnlineState();
  releaseInputs();
  mapScreen = false;
  if (curr.mode === 'online' || curr.phase !== 'menu') {
    curr = createMatch();
    prev = null;
    pickMode = null;
  }
  sync();
}

function openJoinScreen() {
  if (curr.phase !== 'menu' && curr.phase !== 'gameover') return;
  releaseInputs();
  pickMode = null;
  mapScreen = false;
  resetOnlineState();
  onlineScreen = { kind: 'join' };
  sync();
}

function submitJoinCode(raw) {
  const code = normalizeCode(raw);
  if (!isValidCode(code)) {
    ui.setJoinError(
      `Kodlar ${CONFIG.online.roomCodeLength} karakterlidir ve O, 0, I veya 1 içermez.`,
    );
    return;
  }
  ui.setJoinError('');
  onlineRole = 'guest';
  onlineCode = code;
  onlinePing = null;
  guestInMatch = false;
  guestSnaps = [];
  guestLastSeq = -1;
  rematchVotes = { host: false, guest: false };
  onlineScreen = {
    kind: 'online',
    title: 'Odaya Katılınıyor',
    code,
    status: 'Sunucuya bağlanılıyor...',
    cancelLabel: 'İptal',
  };
  ui.setOnline(onlineScreen);
  updateOnlineHud();
  sync();
  online.joinRoom(code, myHeadId());
}

function createOnlineRoom() {
  if (curr.phase !== 'menu' && curr.phase !== 'gameover') return;
  releaseInputs();
  pickMode = null;
  mapScreen = false;
  resetOnlineState();
  onlineRole = 'host';
  rematchVotes = { host: false, guest: false };
  onlineScreen = {
    kind: 'online',
    title: 'Oda Kur',
    code: null,
    status: `Oda kodu ayrılıyor... (${matchSeconds} sn)`,
    cancelLabel: 'İptal',
  };
  ui.setOnline(onlineScreen);
  updateOnlineHud();
  sync();
  online.createRoom(myHeadId(), matchSeconds);
}

function handleRoomCode(code) {
  onlineCode = code;
  onlineRole = 'host';
  showOnline({
    title: 'Oda Hazır',
    code,
    status: `Bu kodu rakibinle paylaş (${onlineMatchSeconds} sn). Katılması bekleniyor...`,
    cancelLabel: 'İptal',
  });
}

function handleOnlineReady(info) {
  onlineMatchSeconds = normalizeMatchSeconds(
    info?.seconds,
    onlineRole === 'host' ? matchSeconds : CONFIG.match.durationSeconds,
  );
  if (info.role === 'host') {
    const hostHead = validHeadId(myHeadId());
    const guestHead = validHeadId(info.head);
    onlineRole = 'host';
    startOnlineMatch([hostHead, guestHead], true, lastMap, onlineMatchSeconds);
  } else {
    onlineRole = 'guest';
    onlineScreen = {
      kind: 'online',
      title: 'Bağlandı',
      code: onlineCode,
      status: `Bağlandı! Sunucunun maçı başlatması bekleniyor... (${onlineMatchSeconds} sn)`,
      cancelLabel: 'Ayrıl',
    };
    ui.setOnline(onlineScreen);
    updateOnlineHud();
    sync();
  }
}

function handleOnlineError(message) {
  const keepCode = onlineCode;
  onlineRole = null;
  onlinePing = null;
  guestInMatch = false;
  guestSnaps = [];
  guestLastSeq = -1;
  releaseInputs();
  if (onlineScreen?.kind === 'join') {
    ui.setJoinError(message);
    updateOnlineHud();
    return;
  }
  onlineScreen = {
    kind: 'online',
    title: 'Online sorun',
    code: keepCode,
    status: '',
    error: message,
    cancelLabel: 'Ana menüye dön',
  };
  ui.setOnline(onlineScreen);
  updateOnlineHud();
  sync();
}

function handleOnlineDisconnected(message) {
  onlineRole = null;
  onlinePing = null;
  onlineCode = null;
  onlineScreen = null;
  guestInMatch = false;
  guestSnaps = [];
  guestLastSeq = -1;
  rematchVotes = { host: false, guest: false };
  bot = null;
  prev = null;
  curr = createMatch();
  pickMode = null;
  pausedForPortrait = false;
  leagueScreen = null;
  leagueView = null;
  leagueMatch = null;
  leaguePenalty = null;
  releaseInputs();
  onlineScreen = {
    kind: 'online',
    title: 'Bağlantı kesildi',
    code: null,
    status: '',
    error: message,
    cancelLabel: 'Ana menüye dön',
  };
  ui.setOnline(onlineScreen);
  updateOnlineHud();
  sync();
  updateOrientation();
}

function handlePing(ms) {
  onlinePing = ms;
  updateOnlineHud();
}

function handleRemoteInput(input) {
  if (input.jump && !remoteInput.jump) remoteJumpLatch = true;
  if (input.kick && !remoteInput.kick) remoteKickLatch = true;
  if (input.fireShot && !remoteInput.fireShot) remoteFireLatch = true;
  remoteInput = {
    left: Boolean(input.left),
    right: Boolean(input.right),
    jump: Boolean(input.jump),
    kick: Boolean(input.kick),
    fireShot: Boolean(input.fireShot),
  };
}

function consumeRemoteInput() {
  const input = {
    left: remoteInput.left,
    right: remoteInput.right,
    jump: remoteInput.jump || remoteJumpLatch,
    kick: remoteInput.kick || remoteKickLatch,
    fireShot: remoteInput.fireShot || remoteFireLatch,
  };
  remoteJumpLatch = false;
  remoteKickLatch = false;
  remoteFireLatch = false;
  return input;
}

function sendGuestInput(input, force = false) {
  if (onlineRole !== 'guest' || !guestInMatch) return;
  const next = {
    left: Boolean(input.left),
    right: Boolean(input.right),
    jump: Boolean(input.jump),
    kick: Boolean(input.kick),
    fireShot: Boolean(input.fireShot),
  };
  if (
    !force &&
    lastSentGuestInput &&
    next.left === lastSentGuestInput.left &&
    next.right === lastSentGuestInput.right &&
    next.jump === lastSentGuestInput.jump &&
    next.kick === lastSentGuestInput.kick &&
    next.fireShot === lastSentGuestInput.fireShot
  ) {
    return;
  }
  lastSentGuestInput = next;
  online.sendInput(next);
}

function sendHostSnapshot() {
  if (onlineRole !== 'host' || curr.mode !== 'online') return;
  hostSnapshotSeq += 1;
  online.sendSnapshot(hostSnapshotSeq, curr);
}

function startOnlineMatch(headIds, freshSession, mapId = lastMap, seconds = onlineMatchSeconds) {
  if (freshSession) {
    hostSnapshotSeq = 0;
    snapshotTicks = 0;
  }
  onlineMatchSeconds = normalizeMatchSeconds(seconds, matchSeconds);
  const durationTicks = Math.max(
    1,
    Math.round(onlineMatchSeconds * CONFIG.loop.ticksPerSecond),
  );
  leagueScreen = null;
  leagueView = null;
  leagueMatch = null;
  leaguePenalty = null;
  lastMode = 'online';
  lastHeads = headIds;
  lastMap = mapId || lastMap || DEFAULT_MAP_ID;
  matchCount += 1;
  bot = null;
  prev = null;
  curr = createMatch({
    phase: 'kickoff',
    mode: 'online',
    heads: headIds,
    map: lastMap,
    seed: (matchCount * 2654435761) >>> 0,
    durationTicks,
  });
  pausedForPortrait = false;
  guestInMatch = false;
  guestSnaps = [];
  guestLastSeq = -1;
  rematchVotes = { host: false, guest: false };
  remoteInput = { ...IDLE_INPUT };
  remoteJumpLatch = false;
  remoteKickLatch = false;
  remoteFireLatch = false;
  lastSentGuestInput = null;
  input.clear();
  touch.clear();
  onlineScreen = null;
  ui.setRematchState();
  updateOnlineHud();
  sync();
  updateOrientation();
  sendHostSnapshot();
}

function handleSnapshot(seq, state) {
  if (onlineRole !== 'guest') return;
  if (seq <= guestLastSeq) return;
  guestLastSeq = seq;
  guestInMatch = true;
  if (state.phase !== 'gameover' && (rematchVotes.host || rematchVotes.guest)) {
    rematchVotes = { host: false, guest: false };
  }
  const snapshot = { seq, state, t: performance.now() };
  guestSnaps.push(snapshot);
  if (guestSnaps.length > 10) guestSnaps.shift();
  const before = curr;
  curr = state;
  prev = state;
  playSounds(before, state);
  if (onlineScreen) onlineScreen = null;
  sync();
}

function updateRematchUi() {
  if (onlineRole !== 'host' && onlineRole !== 'guest') {
    ui.setRematchState();
    return;
  }
  const localVoted = onlineRole === 'host' ? rematchVotes.host : rematchVotes.guest;
  const remoteVoted = onlineRole === 'host' ? rematchVotes.guest : rematchVotes.host;
  let note = '';
  if (rematchVotes.host && rematchVotes.guest) note = 'İkiniz de hazırsınız — rövanş başlıyor...';
  else if (localVoted) note = 'Rakip bekleniyor...';
  else if (remoteVoted) {
    note = onlineRole === 'host' ? 'Rakip rövanş istiyor.' : 'Sunucu rövanş istiyor.';
  }
  ui.setRematchState({ disabled: localVoted, note });
}

function maybeStartOnlineRematch() {
  if (onlineRole !== 'host') return;
  if (!(rematchVotes.host && rematchVotes.guest)) return;
  const headIds = [
    curr.players?.[0]?.head || DEFAULT_HEAD_ID,
    curr.players?.[1]?.head || DEFAULT_HEAD_ID,
  ];
  rematchVotes = { host: false, guest: false };
  startOnlineMatch(headIds, false, curr.map || lastMap, onlineMatchSeconds);
}

function handleRemoteRematch() {
  if (onlineRole === 'host') {
    rematchVotes.guest = true;
    updateRematchUi();
    maybeStartOnlineRematch();
  } else if (onlineRole === 'guest') {
    rematchVotes.host = true;
    updateRematchUi();
  }
}

function requestRematch() {
  if (leagueMatch) {
    finishLeagueMatch();
    return;
  }
  if (onlineRole === 'host' || onlineRole === 'guest') {
    if (curr.mode !== 'online' || curr.phase !== 'gameover') return;
    if (onlineRole === 'host') rematchVotes.host = true;
    else rematchVotes.guest = true;
    online.sendRematch();
    updateRematchUi();
    if (onlineRole === 'host') maybeStartOnlineRematch();
    return;
  }
  startMatch(lastMode, lastDifficulty, lastHeads, lastMap);
}

function refreshHeads() {
  if (!pickMode) return;
  ui.setHeads({ mode: pickMode, picks, ready });
}

function refreshMap() {
  if (!pickMode || !mapScreen) return;
  ui.setMaps({ mode: pickMode, pick: mapPick });
}

function changeMap(delta) {
  if (!mapScreen || !MOBILE_MAPS.length) return;
  mapPick = (mapPick + delta + MOBILE_MAPS.length) % MOBILE_MAPS.length;
  refreshMap();
}

function openMapScreen() {
  mapScreen = true;
  ready = [false, false];
  refreshMap();
  sync();
}

function backFromMap() {
  if (!mapScreen) return;
  mapScreen = false;
  refreshHeads();
  sync();
}

function confirmMap() {
  if (!pickMode || !mapScreen) return;
  const mode = pickMode;
  const p1 = heads[picks[0]]?.id || DEFAULT_HEAD_ID;
  const p2 =
    mode === 'bot' ? botHeadId(p1) : heads[picks[1]]?.id || DEFAULT_HEAD_ID;
  const mapId = MOBILE_MAPS[mapPick]?.id || DEFAULT_MAP_ID;
  lastMap = mapId;
  try {
    localStorage.setItem(
      HEADS_STORAGE_KEY,
      JSON.stringify({
        p1,
        p2: heads[picks[1]]?.id || DEFAULT_HEAD_ID,
        map: mapId,
      }),
    );
  } catch {
    // Private mode: the choice simply is not remembered.
  }
  mapScreen = false;
  pickMode = null;
  ready = [false, false];
  if (mode === 'online-create') {
    createOnlineRoom();
    return;
  }
  startMatch(mode, pickDifficulty, [p1, p2], mapId);
}

function openHeads(mode, difficulty = lastDifficulty) {
  if (curr.phase !== 'menu' && curr.phase !== 'gameover') return;
  if (device === 'mobile' && mode === 'local') mode = 'bot';
  pickMode =
    mode === 'local' ||
    mode === 'online-create' ||
    mode === 'online-join' ||
    mode === 'tournament-create' ||
    mode === 'tournament-join'
      ? mode
      : 'bot';
  pickDifficulty = difficulty;
  mapScreen = false;
  ready = [false, false];
  leagueScreen = null;
  leagueView = null;
  leagueMatch = null;
  leaguePenalty = null;
  input.clear();
  touch.clear();
  refreshHeads();
  sync();
}

function closeHeads() {
  if (!pickMode) return;
  pickMode = null;
  mapScreen = false;
  ready = [false, false];
  input.clear();
  touch.clear();
  sync();
}

function changeHead(playerIndex, delta) {
  if (!pickMode || !heads.length) return;
  const player = pickMode === 'local' ? playerIndex : 0;
  picks[player] = (picks[player] + delta + heads.length) % heads.length;
  ready[player] = false;
  refreshHeads();
}

function toggleHeadReady(playerIndex) {
  if (pickMode !== 'local') return;
  ready[playerIndex] = !ready[playerIndex];
  refreshHeads();
  if (ready[0] && ready[1]) confirmHeads();
}

function botHeadId(playerHeadId) {
  const others = heads.filter((head) => head.id !== playerHeadId);
  const pool = others.length ? others : heads;
  return pool[Math.floor(Math.random() * pool.length)]?.id || playerHeadId;
}

function confirmHeads() {
  if (!pickMode) return;
  if (pickMode === 'local' && !(ready[0] && ready[1])) return;
  const mode = pickMode;
  const p1 = heads[picks[0]]?.id || DEFAULT_HEAD_ID;
  const p2 =
    mode === 'bot' ? botHeadId(p1) : heads[picks[1]]?.id || DEFAULT_HEAD_ID;
  try {
    localStorage.setItem(
      HEADS_STORAGE_KEY,
      JSON.stringify({
        p1: heads[picks[0]]?.id || DEFAULT_HEAD_ID,
        p2: heads[picks[1]]?.id || DEFAULT_HEAD_ID,
        map: MOBILE_MAPS[mapPick]?.id || DEFAULT_MAP_ID,
      }),
    );
  } catch {
    // Private mode: the choice simply is not remembered.
  }
  if (mode === 'league') {
    pickMode = null;
    ready = [false, false];
    createNewLeague(p1);
    return;
  }
  if (mode === 'tournament-create') {
    pickMode = null;
    ready = [false, false];
    openTournamentCreateFromHead(p1);
    return;
  }
  if (mode === 'tournament-join') {
    pickMode = null;
    ready = [false, false];
    openTournamentJoinForm(p1);
    return;
  }
  // Mobile bot/online-host choose the map before starting; desktop skips this.
  if (device === 'mobile' && (mode === 'bot' || mode === 'online-create')) {
    openMapScreen();
    return;
  }
  pickMode = null;
  ready = [false, false];
  if (mode === 'online-create') {
    lastMap = DEFAULT_MAP_ID;
    createOnlineRoom();
    return;
  }
  if (mode === 'online-join') {
    openJoinScreen();
    return;
  }
  startMatch(mode, pickDifficulty, [p1, p2], DEFAULT_MAP_ID);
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

function leagueProgressText(current) {
  if (!current) return '';
  const player = getPlayerTeam(current);
  if (!player) return '';
  const rowIndex = (current.table || []).findIndex((row) => row.teamId === PLAYER_TEAM_ID);
  const row = rowIndex >= 0 ? current.table[rowIndex] : null;
  const position = rowIndex >= 0 ? `${rowIndex + 1}.` : '\u2014';
  const points = row ? `${row.points} puan` : '';
  if (current.stage === LEAGUE_STAGES.PODIUM) {
    const places = { first: '1.', second: '2.', third: '3.', fourth: '4.' };
    const place = Object.entries(current.podium || {}).find(
      ([, id]) => id === PLAYER_TEAM_ID,
    )?.[0];
    return place ? `Sezon tamamlandı \u00b7 ${places[place]} sıra` : 'Sezon tamamlandı';
  }
  if (current.stage === LEAGUE_STAGES.SEMI) return `Yarı final \u00b7 ${points} \u00b7 ${position}`;
  if (current.stage === LEAGUE_STAGES.FINALS) return `Finaller \u00b7 ${points} \u00b7 ${position}`;
  return `Hafta ${current.round}/${CONFIG.league.rounds} \u00b7 ${points} \u00b7 ${position}`;
}

function refreshLeagueMenu() {
  ui.setLeagueMenu({
    hasSave: Boolean(league),
    progress: league ? leagueProgressText(league) : '',
  });
}

function saveLeague() {
  if (!league) return;
  leagueStore.save(league);
  refreshLeagueMenu();
}

function setLeagueView(view) {
  leagueView = view;
  leagueScreen = view.kind;
  ui.setLeague(view);
  sync();
}

function showLeagueScreen(view) {
  leagueMatch = null;
  bot = null;
  prev = null;
  pausedForPortrait = false;
  curr = createMatch();
  setLeagueView(view);
  updateOrientation();
}

function openLeagueHeads() {
  leagueScreen = null;
  leagueView = null;
  leagueMatch = null;
  leaguePenalty = null;
  pickMode = 'league';
  mapScreen = false;
  ready = [false, false];
  input.clear();
  touch.clear();
  refreshHeads();
  sync();
}

function createNewLeague(playerHeadId) {
  const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  league = createLeague({
    seed,
    playerHeadId,
    heads: heads.map((head) => ({ id: head.id })),
    teamsData: leagueTeams,
    log: (message) => console.warn(message),
  });
  leagueMatch = null;
  leaguePenalty = null;
  saveLeague();
  prepareLeagueFixture();
}

function ensurePlayerMatchMap() {
  if (!league) return null;
  const next = getNextPlayerMatch(league);
  if (!next) return null;
  let match = next.match;
  let map = leagueMaps.find((item) => item.id === match.mapId) || null;
  if (!match.mapId || !map) {
    const assigned = assignMatchMap(league, match.id, leagueMaps);
    league = assigned.league;
    map = assigned.map;
    saveLeague();
    match = getLeagueMatch(league, match.id) || match;
  }
  return { next, match, map };
}

function prepareLeagueFixture() {
  if (!league) {
    toMenu();
    return;
  }
  if (league.stage === LEAGUE_STAGES.PODIUM) {
    showLeaguePodium();
    return;
  }
  const ensured = ensurePlayerMatchMap();
  if (!ensured) {
    showLeagueBracket();
    return;
  }
  const { next, match, map } = ensured;
  const knockout = next.kind !== 'league';
  const note = knockout
    ? 'Eleme: beraberlik altın gole, ardından penaltılara gider.'
    : `Galibiyet ${CONFIG.league.points.win} \u00b7 Beraberlik ${CONFIG.league.points.draw} \u00b7 Mağlubiyet ${CONFIG.league.points.loss}`;
  showLeagueScreen({
    kind: 'fixture',
    stage: next.kind,
    round: next.round,
    league,
    match,
    map,
    matchSeconds,
    matchOptions: CONFIG.match.durationOptions,
    allowSimulate: isPlayerOutOfTitleRace(league),
    note,
  });
}

function showLeagueTable(round) {
  if (!league) return;
  showLeagueScreen({
    kind: 'table',
    round,
    league,
    results: getRoundFixtures(league, round),
    allowSimulate:
      league.stage !== LEAGUE_STAGES.LEAGUE && isPlayerOutOfTitleRace(league),
  });
}

function showLeagueBracket() {
  if (!league) return;
  if (league.stage === LEAGUE_STAGES.PODIUM) {
    showLeaguePodium();
    return;
  }
  ensurePlayerMatchMap();
  const next = getNextPlayerMatch(league);
  const titleRace = !isPlayerOutOfTitleRace(league);
  const note = next
    ? titleRace
      ? 'Kazan ve ilerle. Beraberlik altın gole, ardından penaltılara gider.'
      : 'Üçüncülük için oynuyorsun. Podyuma geçmek için kalanı simüle et.'
    : 'Şampiyonluk yarışının dışındasın. Podyumu görmek için kalanı simüle et.';
  showLeagueScreen({
    kind: 'bracket',
    league,
    allowSimulate: !titleRace || !next,
    note,
  });
}

function showLeaguePodium() {
  if (!league) return;
  showLeagueScreen({ kind: 'podium', league });
}

function startNewLeague() {
  if (league && league.stage !== LEAGUE_STAGES.PODIUM) {
    showLeagueScreen({ kind: 'confirm' });
    return;
  }
  openLeagueHeads();
}

function continueOrStartLeague() {
  if (!league) {
    openLeagueHeads();
    return;
  }
  resumeLeagueFlow();
}

function resumeLeagueFlow() {
  if (!league) {
    openLeagueHeads();
    return;
  }
  if (league.pendingPenaltyMatchId) {
    const match = getLeagueMatch(league, league.pendingPenaltyMatchId);
    if (match) {
      leaguePenalty = { matchId: match.id };
      showLeagueScreen({ kind: 'penalties', league, match });
      return;
    }
    league = { ...league, pendingPenaltyMatchId: null };
    saveLeague();
  }
  if (league.stage === LEAGUE_STAGES.PODIUM) {
    showLeaguePodium();
    return;
  }
  if (league.stage === LEAGUE_STAGES.LEAGUE) {
    if (getNextPlayerMatch(league)) {
      prepareLeagueFixture();
      return;
    }
    if (isRoundComplete(league, league.round)) {
      const completed = league.round;
      league = advanceLeagueRound(league);
      saveLeague();
      if (league.stage === LEAGUE_STAGES.LEAGUE) {
        prepareLeagueFixture();
      } else {
        showLeagueTable(completed);
      }
      return;
    }
    showLeagueTable(league.round);
    return;
  }
  showLeagueBracket();
}

function startLeagueMatch() {
  if (!league || curr.phase !== 'menu') return;
  const ensured = ensurePlayerMatchMap();
  if (!ensured) {
    showLeagueBracket();
    return;
  }
  const { next, match } = ensured;
  const map =
    leagueMaps.find((item) => item.id === match.mapId) ||
    leagueMaps[0] || {
      id: DEFAULT_MAP_ID,
      name: 'Klasik Arena',
      background: null,
      barrierLayout: 'none',
    };
  const home = getTeam(league, match.homeId);
  const away = getTeam(league, match.awayId);
  const playerTeam = getPlayerTeam(league);
  const opponentTeam = match.homeId === PLAYER_TEAM_ID ? away : home;
  const difficulty = opponentTeam?.difficulty || opponentTeam?.tier || 'medium';
  const knockout = next.kind !== 'league';
  const seed = hashString(`${league.seed}:${match.id}`);
  const durationTicks = Math.max(
    1,
    Math.round(matchSeconds * CONFIG.loop.ticksPerSecond),
  );
  const goldenGoalLimitTicks = knockout
    ? Math.max(
        1,
        Math.round(CONFIG.league.knockoutGoldenGoalSeconds * CONFIG.loop.ticksPerSecond),
      )
    : null;
  leagueMatch = { kind: next.kind, matchId: match.id, round: next.round ?? null };
  leaguePenalty = null;
  leagueScreen = null;
  leagueView = null;
  curr = createMatch({
    phase: 'kickoff',
    mode: 'bot',
    botDifficulty: difficulty,
    heads: [playerTeam.headId, opponentTeam.headId],
    headTints: [playerTeam.tint, opponentTeam.tint],
    map: map.id,
    mapName: map.name,
    background: map.background || null,
    teamNames: [playerTeam.name, opponentTeam.name],
    barrierLayout: map.barrierLayout,
    barrierLocked: true,
    seed,
    durationTicks,
    goldenGoalEnabled: knockout,
    goldenGoalLimitTicks,
  });
  bot = createBot({ difficulty, playerIndex: 1, seed });
  prev = null;
  pausedForPortrait = false;
  input.clear();
  touch.clear();
  sync();
  updateOrientation();
}

function commitLeagueResult() {
  if (!league || !leagueMatch || curr.phase !== 'gameover') return false;
  const { kind, matchId } = leagueMatch;
  const playerGoals = curr.score[0];
  const opponentGoals = curr.score[1];
  league = recordPlayerResult(league, matchId, playerGoals, opponentGoals);
  const finishedMatch = getLeagueMatch(league, matchId);
  league = {
    ...league,
    pendingPenaltyMatchId: finishedMatch?.penalties ? matchId : null,
  };
  if (kind === 'league') {
    league = simulateRoundRest(league, league.round);
    league = advanceLeagueRound(league);
  }
  saveLeague();
  leagueMatch = null;
  return true;
}

function finishLeagueMatch() {
  if (!league || !leagueMatch || curr.phase !== 'gameover') return;
  const { kind, matchId } = leagueMatch;
  const completedRound = league.round;
  if (!commitLeagueResult()) return;
  if (kind === 'league') {
    showLeagueTable(completedRound);
    return;
  }
  const match = getLeagueMatch(league, matchId);
  if (match && match.homeGoals === match.awayGoals && match.penalties) {
    leaguePenalty = { matchId };
    showLeagueScreen({ kind: 'penalties', league, match });
    return;
  }
  afterLeagueKnockout();
}

function afterLeagueKnockout() {
  leaguePenalty = null;
  if (!league) return;
  if (league.pendingPenaltyMatchId) {
    league = { ...league, pendingPenaltyMatchId: null };
    saveLeague();
  }
  if (league.stage === LEAGUE_STAGES.PODIUM) {
    showLeaguePodium();
    return;
  }
  showLeagueBracket();
}

function leagueNext() {
  if (!league) return;
  if (league.stage === LEAGUE_STAGES.LEAGUE) {
    prepareLeagueFixture();
    return;
  }
  if (league.stage === LEAGUE_STAGES.PODIUM) {
    showLeaguePodium();
    return;
  }
  showLeagueBracket();
}

function simulateLeagueRest() {
  if (!league) return;
  league = simulateRest(league);
  league = { ...league, pendingPenaltyMatchId: null };
  saveLeague();
  leagueMatch = null;
  leaguePenalty = null;
  showLeaguePodium();
}

function handleLeagueAction(action) {
  switch (action) {
    case 'continue-or-start':
      continueOrStartLeague();
      break;
    case 'new':
      startNewLeague();
      break;
    case 'confirm-new':
      league = null;
      leagueStore.clear();
      refreshLeagueMenu();
      openLeagueHeads();
      break;
    case 'cancel-new':
      toMenu();
      break;
    case 'play':
      startLeagueMatch();
      break;
    case 'simulate':
      simulateLeagueRest();
      break;
    case 'next':
      leagueNext();
      break;
    case 'match-continue':
      finishLeagueMatch();
      break;
    case 'penalty-continue':
      afterLeagueKnockout();
      break;
    case 'podium-new':
      startNewLeague();
      break;
    case 'podium-menu':
    case 'menu':
      toMenu();
      break;
    default:
      break;
  }
}

function screenFor() {
  if (deviceScreen) return 'device';
  if (tournamentMatch) return null;
  if (tournamentView) return 'tournament';
  if (pickMode) return mapScreen ? 'map' : 'heads';
  if (leagueScreen) return 'league';
  if (onlineScreen) return onlineScreen.kind === 'join' ? 'join' : 'online';
  if (curr.phase === 'menu') return 'menu';
  if (curr.phase === 'paused') return 'pause';
  if (curr.phase === 'gameover') return 'end';
  return null;
}

function leagueMatchInfo() {
  if (!leagueMatch) return { note: '', opponent: '', knockout: false };
  const labels = {
    league: 'Lig',
    semi: 'Yarı final',
    final: 'Final',
    third: 'Üçüncülük maçı',
  };
  let opponent = 'Rakip';
  if (league) {
    const match = getLeagueMatch(league, leagueMatch.matchId);
    if (match) {
      const opponentId =
        match.homeId === PLAYER_TEAM_ID ? match.awayId : match.homeId;
      opponent = getTeam(league, opponentId)?.name || opponent;
    }
  }
  const note =
    leagueMatch.kind === 'league'
      ? `Lig \u00b7 ${leagueMatch.round}. Hafta`
      : labels[leagueMatch.kind] || 'Eleme';
  return { note, opponent, knockout: leagueMatch.kind !== 'league' };
}

function updateFireButton() {
  if (!touchFireBtn) return;
  const localIndex = onlineRole === 'guest' ? 1 : 0;
  const cooldown = Math.max(0, curr.players?.[localIndex]?.fireShotCooldown || 0);
  const seconds = Math.ceil(cooldown / CONFIG.loop.ticksPerSecond);
  const stateKey = `${seconds}:${curr.phase}`;
  if (stateKey === lastFireButtonState) return;
  lastFireButtonState = stateKey;
  touchFireBtn.textContent = seconds > 0 ? `${seconds}s` : 'Ateş';
  touchFireBtn.classList.toggle('is-cooling', seconds > 0);
  touchFireBtn.setAttribute(
    'aria-label',
    seconds > 0 ? `Ateş vuruşu, ${seconds} saniye bekliyor` : 'Ateş vuruşu',
  );
}

function normalizeEmojiIndex(value) {
  const index = Number(value);
  if (!Number.isInteger(index) || index < 0 || index >= CONFIG.emojis.count) return null;
  return index;
}

function isEmojiMatchActive() {
  return (
    device === 'mobile' &&
    !deviceScreen &&
    !pickMode &&
    !leagueScreen &&
    !onlineScreen &&
    !tournamentView &&
    screenFor() === null &&
    curr &&
    ['kickoff', 'playing', 'goal'].includes(curr.phase)
  );
}

function emojiSideForActiveMatch() {
  if (tournamentMatch) {
    if (tournamentMatch.mode === 'bot') return 0;
    if (tournamentMatch.homeId === tournamentLocalId) return 0;
    if (tournamentMatch.awayId === tournamentLocalId) return 1;
    return 0;
  }
  if (onlineRole === 'guest') return 1;
  return 0;
}

function showEmojiBubble(side, index) {
  const bubble = emojiBubbleEls[side];
  if (!bubble) return;
  const value = normalizeEmojiIndex(index);
  if (value === null) return;
  if (emojiBubbleTimers[side]) clearTimeout(emojiBubbleTimers[side]);
  bubble.dataset.emoji = String(value);
  bubble.classList.remove('is-visible');
  void bubble.offsetWidth;
  bubble.classList.add('is-visible');
  emojiBubbleTimers[side] = setTimeout(() => {
    bubble.classList.remove('is-visible');
    emojiBubbleTimers[side] = 0;
  }, CONFIG.emojis.displayMs);
}

function updateEmojiUi() {
  const active = isEmojiMatchActive();
  const side = active ? emojiSideForActiveMatch() : 0;
  const key = `${active}:${side}`;
  if (key === emojiUiKey) return;
  emojiUiKey = key;
  if (!emojiLayerEl) return;
  emojiLayerEl.hidden = !active;
  if (!active) {
    emojiPickerEl.hidden = true;
    for (let index = 0; index < emojiBubbleEls.length; index += 1) {
      const bubble = emojiBubbleEls[index];
      if (emojiBubbleTimers[index]) {
        clearTimeout(emojiBubbleTimers[index]);
        emojiBubbleTimers[index] = 0;
      }
      bubble?.classList.remove('is-visible');
    }
    return;
  }
  emojiActiveSide = side;
  emojiPickerEl.hidden = false;
  emojiPickerEl.classList.toggle('side-left', side === 0);
  emojiPickerEl.classList.toggle('side-right', side === 1);
}

function sendLocalEmoji(index) {
  const value = normalizeEmojiIndex(index);
  if (value === null || !isEmojiMatchActive()) return;
  const side = emojiActiveSide;
  if (emojiPickerEl) {
    emojiPickerEl.classList.remove('is-sent');
    void emojiPickerEl.offsetWidth;
    emojiPickerEl.classList.add('is-sent');
    setTimeout(() => emojiPickerEl.classList.remove('is-sent'), 360);
  }
  showEmojiBubble(side, value);
  if (tournamentMatch) {
    if (tournamentMatch.mode === 'client') {
      tournamentNet?.sendFast({
        t: 'emoji',
        matchId: tournamentMatch.matchId,
        index: value,
      });
    } else if (tournamentMatch.mode === 'host') {
      const opponentId = side === 0 ? tournamentMatch.awayId : tournamentMatch.homeId;
      const opponent = tournamentPlayerById(opponentId);
      if (opponent && !opponent.isBot && !opponent.away) {
        tournamentNet?.sendFastToPlayer(opponentId, {
          t: 'emoji',
          matchId: tournamentMatch.matchId,
          index: value,
        });
      }
    }
    return;
  }
  if (onlineRole) online?.sendEmoji(value);
}

function handleOnlineEmoji(index) {
  const value = normalizeEmojiIndex(index);
  if (value === null || !isEmojiMatchActive()) return;
  const senderSide = onlineRole === 'guest' ? 0 : 1;
  showEmojiBubble(senderSide, value);
}

function sync() {
  updateEmojiUi();
  updateFireButton();
  const screen = screenFor();
  document.body.classList.toggle('is-playing', screen === null && device === 'mobile');
  if (screen === currentScreen) return;
  currentScreen = screen;
  const leagueInfo = leagueMatchInfo();
  ui.setScreen(screen, curr, {
    onlineGuest: onlineRole === 'guest' && curr.mode === 'online',
    localIndex: onlineRole === 'guest' ? 1 : onlineRole === 'host' ? 0 : null,
    league: Boolean(leagueMatch),
    leagueNote: leagueInfo.note,
    leagueOpponent: leagueInfo.opponent,
    leagueKnockout: leagueInfo.knockout,
  });
}

function startMatch(
  mode = lastMode,
  difficulty = lastDifficulty,
  headIds = lastHeads,
  mapId = lastMap,
) {
  if (curr.phase !== 'menu' && curr.phase !== 'gameover') return;
  // One phone has one set of buttons, so mobile is always vs the bot.
  if (device === 'mobile' && mode === 'local') mode = 'bot';
  leagueScreen = null;
  leagueView = null;
  leagueMatch = null;
  leaguePenalty = null;
  lastMode = mode;
  lastDifficulty = difficulty;
  if (Array.isArray(headIds) && headIds.length === 2) lastHeads = headIds;
  lastMap = device === 'mobile' ? mapId || lastMap || DEFAULT_MAP_ID : DEFAULT_MAP_ID;
  matchCount += 1;
  curr = createMatch({
    phase: 'kickoff',
    mode,
    botDifficulty: difficulty,
    heads: lastHeads || undefined,
    map: lastMap,
    seed: (matchCount * 2654435761) >>> 0,
    durationTicks: Math.max(
      1,
      Math.round(matchSeconds * CONFIG.loop.ticksPerSecond),
    ),
  });
  bot =
    mode === 'bot'
      ? createBot({
          difficulty,
          playerIndex: 1,
          seed: (matchCount * 2654435761) >>> 0,
        })
      : null;
  prev = null;
  pausedForPortrait = false;
  input.clear();
  touch.clear();
  sync();
  updateOrientation();
}

function toMenu() {
  if (leagueMatch && curr.phase === 'gameover') commitLeagueResult();
  resetOnlineState();
  resetTournamentState();
  curr = createMatch();
  pickMode = null;
  mapScreen = false;
  ready = [false, false];
  bot = null;
  prev = null;
  pausedForPortrait = false;
  leagueScreen = null;
  leagueView = null;
  leagueMatch = null;
  leaguePenalty = null;
  input.clear();
  touch.clear();
  refreshLeagueMenu();
  sync();
}

function resume() {
  if (onlineRole === 'guest') return;
  curr = resumeMatch(curr);
  input.clear();
  touch.clear();
  prev = curr;
  if (onlineRole === 'host' && curr.mode === 'online') sendHostSnapshot();
  sync();
}

function isPortraitBlocked() {
  const portrait = portraitQuery ? portraitQuery.matches : window.innerHeight > window.innerWidth;
  return device === 'mobile' && !deviceScreen && portrait;
}

function updateOrientation() {
  const blocked = isPortraitBlocked();
  document.body.classList.toggle('is-portrait-blocked', blocked);
  document.getElementById('rotate').hidden = !blocked;
  if (tournamentMatch) return;

  if (blocked && !pausedForPortrait) {
    if (onlineRole === 'guest') {
      pausedForPortrait = Boolean(guestInMatch);
      releaseInputs();
      if (guestInMatch) sendGuestInput(IDLE_INPUT, true);
      return;
    }
    const paused = pauseMatch(curr);
    if (paused !== curr) {
      pausedForPortrait = true;
      curr = paused;
      prev = curr;
      if (onlineRole === 'host' && curr.mode === 'online') sendHostSnapshot();
      sync();
    }
  } else if (!blocked && pausedForPortrait) {
    pausedForPortrait = false;
    if (onlineRole === 'guest') return;
    if (curr.phase === 'paused') resume();
  }
}

function readInputs() {
  const inputs = input.read();
  const t = touch.read();
  inputs[0] = {
    left: inputs[0].left || t.left,
    right: inputs[0].right || t.right,
    jump: inputs[0].jump || t.jump,
    kick: inputs[0].kick || t.kick,
    fireShot: inputs[0].fireShot || t.fireShot,
  };
  return inputs;
}

function releaseInputs() {
  input.clear();
  touch.clear();
}

function autoPause() {
  if (tournamentMatch) {
    releaseInputs();
    if (tournamentMatch.mode === 'client' && tournamentNet) {
      tournamentMatch.inputSeq += 1;
      tournamentNet.sendFast({
        t: 'input',
        matchId: tournamentMatch.matchId,
        seq: tournamentMatch.inputSeq,
        input: { ...IDLE_INPUT },
      });
    }
    return;
  }
  if (onlineRole === 'guest') {
    releaseInputs();
    if (guestInMatch) sendGuestInput(IDLE_INPUT, true);
    return;
  }
  const paused = pauseMatch(curr);
  releaseInputs();
  if (paused === curr) return;
  curr = paused;
  prev = curr;
  if (onlineRole === 'host' && curr.mode === 'online') sendHostSnapshot();
  sync();
}

window.addEventListener('keydown', (event) => {
  if (event.repeat || deviceScreen) return;

  const code = event.code || '';
  const escape = code === 'Escape' || event.key === 'Escape';
  const isSpace = code === 'Space' || event.key === ' ' || event.key === 'Spacebar';
  const isEnter = code === 'Enter' || event.key === 'Enter';
  const confirm = isEnter || isSpace;

  if (
    code === 'KeyM' &&
    !(event.target instanceof HTMLInputElement) &&
    !(event.target instanceof HTMLTextAreaElement)
  ) {
    event.preventDefault();
    toggleSound();
    return;
  }

  if (code === 'F3') {
    if (tournamentNet) {
      event.preventDefault();
      tournamentF3Visible = !tournamentF3Visible;
      updateTournamentF3();
    }
    return;
  }

  if (tournamentMatch) {
    if (escape) event.preventDefault();
    return;
  }

  if (tournamentView) {
    if (escape) {
      event.preventDefault();
      handleTournamentAction(tournamentView.kind === 'join' ? 'join-back' : 'cancel');
    }
    return;
  }

  if (onlineScreen) {
    if (escape) {
      event.preventDefault();
      closeOnlineUi();
    }
    return;
  }

  if (mapScreen) {
    if (escape) {
      event.preventDefault();
      backFromMap();
    } else if (code === 'KeyA' || code === 'ArrowLeft') {
      event.preventDefault();
      changeMap(-1);
    } else if (code === 'KeyD' || code === 'ArrowRight') {
      event.preventDefault();
      changeMap(1);
    } else if (confirm) {
      event.preventDefault();
      confirmMap();
    }
    return;
  }

  if (pickMode) {
    if (escape) {
      event.preventDefault();
      closeHeads();
      return;
    }
    if (pickMode !== 'local') {
      if (code === 'KeyA' || code === 'ArrowLeft') {
        event.preventDefault();
        changeHead(0, -1);
      } else if (code === 'KeyD' || code === 'ArrowRight') {
        event.preventDefault();
        changeHead(0, 1);
      } else if (confirm) {
        event.preventDefault();
        confirmHeads();
      }
      return;
    }
    if (code === 'KeyA') {
      event.preventDefault();
      changeHead(0, -1);
    } else if (code === 'KeyD') {
      event.preventDefault();
      changeHead(0, 1);
    } else if (isSpace) {
      event.preventDefault();
      toggleHeadReady(0);
    } else if (code === 'ArrowLeft') {
      event.preventDefault();
      changeHead(1, -1);
    } else if (code === 'ArrowRight') {
      event.preventDefault();
      changeHead(1, 1);
    } else if (isEnter) {
      event.preventDefault();
      toggleHeadReady(1);
    }
    return;
  }

  if (leagueScreen) {
    if (escape) {
      event.preventDefault();
      toMenu();
      return;
    }
    if (!confirm) return;
    // Let a focused league button handle its own activation.
    if (event.target instanceof Element && event.target.closest('button')) return;
    event.preventDefault();
    const primary = document.querySelector('#league-view .btn-primary');
    if (primary) primary.click();
    return;
  }

  if (escape) {
    if (onlineRole === 'guest') {
      event.preventDefault();
      return;
    }
    if (curr.phase === 'paused') {
      event.preventDefault();
      resume();
    } else {
      const paused = pauseMatch(curr);
      if (paused !== curr) {
        event.preventDefault();
        pausedForPortrait = false;
        curr = paused;
        prev = curr;
        if (onlineRole === 'host' && curr.mode === 'online') sendHostSnapshot();
        sync();
      }
    }
    return;
  }

  if (!confirm) return;
  // Let focused buttons handle their own activation.
  if (event.target instanceof Element && event.target.closest('button')) return;
  if (curr.phase === 'menu' || curr.phase === 'gameover') {
    event.preventDefault();
    if (curr.phase === 'gameover') {
      requestRematch();
    } else {
      openHeads(device === 'mobile' ? 'bot' : 'local', lastDifficulty);
    }
  } else if (curr.phase === 'paused') {
    event.preventDefault();
    resume();
  }
});

window.addEventListener('blur', autoPause);
window.addEventListener('pagehide', autoPause);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    autoPause();
    if (tournamentNet?.isHost() && tournamentState) {
      tournamentHostHiddenSince = Date.now();
    }
  } else if (tournamentNet?.isHost()) {
    clearHostHiddenWarning();
    requestTournamentWakeLock();
  }
});
window.addEventListener('resize', updateOrientation);
window.addEventListener('orientationchange', updateOrientation);
if (portraitQuery && portraitQuery.addEventListener) {
  portraitQuery.addEventListener('change', updateOrientation);
}
document.addEventListener('gesturestart', (event) => event.preventDefault(), { passive: false });
document.addEventListener('contextmenu', (event) => event.preventDefault());

function drawSnapshotsFrame(snaps) {
  if (!snaps.length) {
    renderer.draw(prev, curr, 0);
    return;
  }
  const last = snaps[snaps.length - 1];
  if (snaps.length === 1) {
    renderer.draw(last.state, last.state, 0);
    return;
  }
  const renderTime = performance.now() - SNAPSHOT_MS * 1.25;
  while (snaps.length > 2 && snaps[1].t <= renderTime) snaps.shift();
  const a = snaps[0];
  const b = snaps[1];
  if (renderTime >= b.t) {
    const prevSnap = snaps[snaps.length - 2];
    const lastSnap = snaps[snaps.length - 1];
    renderer.draw(prevSnap.state, lastSnap.state, 1);
    return;
  }
  const span = Math.max(1, b.t - a.t);
  const t = Math.max(0, Math.min(1, (renderTime - a.t) / span));
  renderer.draw(a.state, b.state, t);
}

function drawGuestFrame() {
  drawSnapshotsFrame(guestSnaps);
}

const loop = createLoop({
  ticksPerSecond: CONFIG.loop.ticksPerSecond,
  maxFrameSeconds: CONFIG.loop.maxFrameSeconds,
  maxStepsPerFrame: CONFIG.loop.maxStepsPerFrame,
  onStep() {
    if (tournamentMatch) {
      if (tournamentMatch.mode === 'client') stepTournamentMatch();
      return;
    }
    if (onlineRole === 'guest' && guestInMatch) {
      const guestInputs = readInputs();
      sendGuestInput(guestInputs[0]);
      return;
    }
    const inputs = readInputs();
    if (bot && curr.phase !== 'paused' && curr.phase !== 'menu' && curr.phase !== 'gameover') {
      inputs[1] = bot.input(curr);
    } else if (onlineRole === 'host' && curr.mode === 'online') {
      inputs[1] = consumeRemoteInput();
    }
    prev = curr;
    curr = advance(curr, inputs);
    playSounds(prev, curr);
    for (const warning of curr.warnings) console.warn(`[hornets] ${warning}`);
    if (onlineRole === 'host' && curr.mode === 'online') {
      snapshotTicks += 1;
      if (snapshotTicks >= SNAPSHOT_EVERY_TICKS) {
        snapshotTicks = 0;
        sendHostSnapshot();
      }
    }
    sync();
  },
  onRender(alpha) {
    if (tournamentMatch?.mode === 'client') {
      drawSnapshotsFrame(tournamentMatch.guestSnaps);
      return;
    }
    if (onlineRole === 'guest' && guestInMatch) {
      drawGuestFrame();
      return;
    }
    renderer.draw(prev, curr, alpha);
  },
});

ui.setDevice(device || detected);
ui.selectDifficulty(lastDifficulty);
ui.selectMatchSeconds(matchSeconds);
refreshLeagueMenu();
sync();
updateOrientation();
loop.start();

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });
  const checkForUpdate = async () => {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    } catch {
      // Update checks are best effort; next navigation checks again.
    }
  };
  navigator.serviceWorker
    .register('./sw.js', { scope: './', updateViaCache: 'none' })
    .then((reg) => reg.update().catch(() => {}))
    .catch(() => {});
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.serviceWorker.controller) {
      checkForUpdate();
    }
  });
}

registerServiceWorker();

// Dev helpers, only available with ?debug=1. Handy for fast-forwarding a match
// while checking phases and overlays in a real browser.
if (new URLSearchParams(window.location.search).has('debug')) {
  window.__hornets = {
    state() {
      return JSON.parse(JSON.stringify(curr));
    },
    tick(count = 1) {
      for (let i = 0; i < count; i += 1) {
        const inputs = readInputs();
        if (bot && curr.phase !== 'paused' && curr.phase !== 'menu' && curr.phase !== 'gameover') {
          inputs[1] = bot.input(curr);
        }
        const before = curr;
        prev = curr;
        curr = advance(curr, inputs);
        playSounds(before, curr);
      }
      if (onlineRole === 'host' && curr.mode === 'online') sendHostSnapshot();
      sync();
      return this.state();
    },
    placeBall(x, y, vx = 0, vy = 0) {
      curr = { ...curr, ball: { ...curr.ball, x, y, vx, vy } };
      prev = curr;
    },
    start() {
      startMatch(lastMode, lastDifficulty);
    },
    startBot(difficulty = CONFIG.bot.defaultDifficulty) {
      if (curr.phase !== 'menu' && curr.phase !== 'gameover') toMenu();
      startMatch('bot', difficulty);
    },
  };
}
