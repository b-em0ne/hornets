// Serialisable game state: plain objects and arrays only. No functions, no classes.
import { CONFIG } from './config.js';

export const PHASES = Object.freeze({
  MENU: 'menu',
  KICKOFF: 'kickoff',
  PLAYING: 'playing',
  GOAL: 'goal',
  PAUSED: 'paused',
  GAMEOVER: 'gameover',
});

const W = CONFIG.world.width;
const G = CONFIG.field.groundY;

const INPUT_IDLE = Object.freeze({ left: false, right: false, jump: false, kick: false });

export function createPlayer(index) {
  const facing = index === 0 ? 1 : -1;
  const x = W / 2 + (index === 0 ? -1 : 1) * CONFIG.player.kickoffInset;
  const y = G - CONFIG.player.radius;
  return {
    id: index,
    x,
    y,
    vx: 0,
    vy: 0,
    onGround: true,
    facing,
    kickTicks: 0,
    kickCooldown: 0,
    kickConnected: true,
    foot: {
      x: x + facing * CONFIG.player.footRestX,
      y: y + CONFIG.player.footRestY,
      swing: 0,
      active: false,
    },
    prevInput: { ...INPUT_IDLE },
  };
}

export function createBall(overrides = {}) {
  return {
    x: W / 2,
    y: G - CONFIG.match.kickoffBallHeight,
    vx: 0,
    vy: 0,
    idleTicks: 0,
    ...overrides,
  };
}

export function createMatchState(options = {}) {
  return {
    tick: 0,
    phase: PHASES.MENU,
    phaseTicks: 0,
    resumePhase: null,
    clockTicks: 0,
    goldenGoal: false,
    score: [0, 0],
    lastScorer: null,
    winner: null,
    mode: 'local',
    botDifficulty: null,
    players: [createPlayer(0), createPlayer(1)],
    ball: createBall(),
    events: [],
    warnings: [],
    ...options,
  };
}

export function kickoffState(state) {
  return {
    ...state,
    phase: PHASES.KICKOFF,
    resumePhase: null,
    lastScorer: null,
    players: [createPlayer(0), createPlayer(1)],
    ball: createBall(),
    events: [],
    warnings: [],
  };
}
