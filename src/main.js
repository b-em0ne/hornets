// Bootstrap: wires canvas, input, rules, loop and overlay together.
import { CONFIG, TITLE } from './config.js';
import { createBot } from './bot.js';
import { advance, createMatch, pauseMatch, resumeMatch } from './game.js';
import { createKeyboardInput } from './input.js';
import { createLoop } from './loop.js';
import { createRenderer } from './render.js';
import { createUI } from './ui.js';

const canvas = document.getElementById('game');
const renderer = createRenderer(canvas);
const input = createKeyboardInput(window);

document.title = TITLE;
document.getElementById('menu-title').textContent = TITLE;

let prev = null;
let curr = createMatch();
let lastPhase = null;
let bot = null;
let lastMode = 'local';
let lastDifficulty = CONFIG.bot.defaultDifficulty;
let matchCount = 0;

function startMatch(mode = lastMode, difficulty = lastDifficulty) {
  if (curr.phase !== 'menu' && curr.phase !== 'gameover') return;
  lastMode = mode;
  lastDifficulty = difficulty;
  matchCount += 1;
  curr = createMatch({ phase: 'kickoff', mode, botDifficulty: difficulty });
  bot =
    mode === 'bot'
      ? createBot({
          difficulty,
          playerIndex: 1,
          seed: (matchCount * 2654435761) >>> 0,
        })
      : null;
  prev = null;
  lastPhase = null;
  input.clear();
  sync();
}

function toMenu() {
  curr = createMatch();
  bot = null;
  prev = null;
  lastPhase = null;
  input.clear();
  sync();
}

function resume() {
  curr = resumeMatch(curr);
  input.clear();
  sync();
}

const ui = createUI({
  onStart: (mode, difficulty) => startMatch(mode, difficulty),
  onRematch: () => startMatch(lastMode, lastDifficulty),
  onResume: resume,
  onMenu: toMenu,
});

function sync() {
  if (curr.phase === lastPhase) return;
  lastPhase = curr.phase;
  const screen =
    curr.phase === 'menu'
      ? 'menu'
      : curr.phase === 'paused'
        ? 'pause'
        : curr.phase === 'gameover'
          ? 'end'
          : null;
  ui.setScreen(screen, curr);
}

function autoPause() {
  const paused = pauseMatch(curr);
  if (paused === curr) return;
  curr = paused;
  prev = curr;
  sync();
}

window.addEventListener('keydown', (event) => {
  if (event.repeat) return;

  const escape = event.code === 'Escape' || event.key === 'Escape';
  const confirm =
    event.code === 'Enter' ||
    event.code === 'Space' ||
    event.key === 'Enter' ||
    event.key === ' ' ||
    event.key === 'Spacebar';

  if (escape) {
    if (curr.phase === 'paused') {
      event.preventDefault();
      resume();
    } else {
      const paused = pauseMatch(curr);
      if (paused !== curr) {
        event.preventDefault();
        curr = paused;
        prev = curr;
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
    startMatch(curr.phase === 'gameover' ? lastMode : 'local', lastDifficulty);
  } else if (curr.phase === 'paused') {
    event.preventDefault();
    resume();
  }
});

window.addEventListener('blur', autoPause);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) autoPause();
});

const loop = createLoop({
  ticksPerSecond: CONFIG.loop.ticksPerSecond,
  maxFrameSeconds: CONFIG.loop.maxFrameSeconds,
  maxStepsPerFrame: CONFIG.loop.maxStepsPerFrame,
  onStep() {
    const inputs = input.read();
    if (bot && curr.phase !== 'paused' && curr.phase !== 'menu' && curr.phase !== 'gameover') {
      inputs[1] = bot.input(curr);
    }
    prev = curr;
    curr = advance(curr, inputs);
    for (const warning of curr.warnings) console.warn(`[hornets] ${warning}`);
    sync();
  },
  onRender(alpha) {
    renderer.draw(prev, curr, alpha);
  },
});

sync();
loop.start();

// Dev helpers, only available with ?debug=1. Handy for fast-forwarding a match
// while checking phases and overlays in a real browser.
if (new URLSearchParams(window.location.search).has('debug')) {
  window.__hornets = {
    state() {
      return JSON.parse(JSON.stringify(curr));
    },
    tick(count = 1) {
      for (let i = 0; i < count; i += 1) {
        const inputs = input.read();
        if (bot && curr.phase !== 'paused' && curr.phase !== 'menu' && curr.phase !== 'gameover') {
          inputs[1] = bot.input(curr);
        }
        prev = curr;
        curr = advance(curr, inputs);
      }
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
