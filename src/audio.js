// Sound effects: file playback via Web Audio (with an HTMLAudio fallback) and
// pure cue detection from state transitions. Never touches simulation state.

export const SOUND_SOURCES = Object.freeze({
  touch: './assets/sounds/touch.wav',
  kick: './assets/sounds/kick.wav',
  goal: './assets/sounds/scoring-goal.wav',
});

const MIX = Object.freeze({
  touch: { gain: 0.85, cooldownMs: 70 },
  kick: { gain: 0.85, cooldownMs: 120 },
  goal: { gain: 0.62, cooldownMs: 1500 },
});

// Compare two consecutive states (ticks or online snapshots) and return the
// sound cues that happened between them. Counters let online guests hear
// events even though they only receive 30 Hz state snapshots.
export function soundCues(previous, next) {
  const cues = [];
  if (!previous || !next) return cues;

  const before = previous.sfx || {};
  const after = next.sfx || {};
  if ((after.touch || 0) > (before.touch || 0)) cues.push('touch');
  if ((after.kick || 0) > (before.kick || 0)) cues.push('kick');

  const beforeScore = previous.score || [0, 0];
  const afterScore = next.score || [0, 0];
  if (afterScore[0] > beforeScore[0] || afterScore[1] > beforeScore[1]) {
    cues.push('goal');
  }
  return cues;
}

export function createAudio({ storageKey = 'hornets.muted' } = {}) {
  const hasDom = typeof window !== 'undefined';
  let muted = readMuted();
  let ctx = null;
  let master = null;
  let fetchPromise = null;
  let decodePromise = null;
  let decoded = false;
  const raw = {};
  const buffers = {};
  const lastPlayed = { touch: -Infinity, kick: -Infinity, goal: -Infinity };

  function readMuted() {
    try {
      return hasDom && window.localStorage.getItem(storageKey) === '1';
    } catch {
      return false;
    }
  }

  function ensureContext() {
    if (ctx) return ctx;
    if (!hasDom) return null;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 1;
      master.connect(ctx.destination);
    } catch {
      ctx = null;
      master = null;
    }
    return ctx;
  }

  function decodeAvailable() {
    if (!ctx || decoded || decodePromise) return decodePromise;
    const entries = Object.entries(raw).filter(([name]) => !buffers[name]);
    if (!entries.length) return Promise.resolve();
    decodePromise = Promise.all(
      entries.map(async ([name, data]) => {
        try {
          buffers[name] = await ctx.decodeAudioData(data.slice(0));
        } catch {
          // Leave this cue to the HTMLAudio fallback.
        }
      }),
    ).then(() => {
      decoded = true;
      decodePromise = null;
    });
    return decodePromise;
  }

  function startFetch() {
    if (fetchPromise || typeof fetch !== 'function') return fetchPromise;
    fetchPromise = Promise.all(
      Object.entries(SOUND_SOURCES).map(async ([name, url]) => {
        try {
          const response = await fetch(url);
          if (!response.ok) return;
          raw[name] = await response.arrayBuffer();
        } catch {
          // Offline/unsupported fetch: fallback playback can still try <audio>.
        }
      }),
    ).then(() => {
      decodeAvailable();
    });
    return fetchPromise;
  }

  // Must be called from a user gesture (pointerdown/keydown/touchstart) so
  // mobile browsers allow audio to start.
  function unlock() {
    const context = ensureContext();
    startFetch();
    if (!context) return;
    decodeAvailable();
    if (context.state === 'suspended') {
      const resumed = context.resume();
      if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
    }
  }

  function playFallback(name, gain) {
    if (typeof Audio === 'undefined') return;
    try {
      const element = new Audio(SOUND_SOURCES[name]);
      element.preload = 'auto';
      element.volume = Math.max(0, Math.min(1, gain));
      const started = element.play();
      if (started && typeof started.catch === 'function') started.catch(() => {});
    } catch {
      // Audio is best effort; never break gameplay.
    }
  }

  function play(name) {
    if (muted) return;
    const mix = MIX[name];
    if (!mix) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const last = lastPlayed[name];
    if (Number.isFinite(last) && now - last < mix.cooldownMs) return;
    lastPlayed[name] = now;

    const context = ensureContext();
    if (context && buffers[name]) {
      try {
        if (context.state === 'suspended') {
          const resumed = context.resume();
          if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
        }
        const source = context.createBufferSource();
        source.buffer = buffers[name];
        const gain = context.createGain();
        gain.gain.value = mix.gain;
        source.connect(gain);
        gain.connect(master);
        source.start(0);
        return;
      } catch {
        // Fall through to HTMLAudio.
      }
    }
    playFallback(name, mix.gain);
  }

  function setMuted(value) {
    muted = Boolean(value);
    try {
      if (hasDom) window.localStorage.setItem(storageKey, muted ? '1' : '0');
    } catch {
      // Private mode: mute simply is not remembered.
    }
    if (ctx && master) {
      try {
        master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.015);
      } catch {
        master.gain.value = muted ? 0 : 1;
      }
    }
    return muted;
  }

  startFetch();

  return {
    unlock,
    play,
    setMuted,
    isMuted: () => muted,
    preload: startFetch,
  };
}
