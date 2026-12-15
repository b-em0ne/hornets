// Serialisable game state: plain objects and arrays only. No functions, no classes.
import { CONFIG } from './config.js';
import { DEFAULT_HEAD_ID } from './heads.js';
import { DEFAULT_MAP_ID } from './maps.js';
import { createAugmentState, resetAugments } from './augments.js';
import { DEFAULT_BARRIER_LAYOUT, pickBarrierLayout } from './barriers.js';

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

export function createPlayer(index, head = DEFAULT_HEAD_ID) {
  const facing = index === 0 ? 1 : -1;
  const x = W / 2 + (index === 0 ? -1 : 1) * CONFIG.player.kickoffInset;
  const y = G - CONFIG.player.radius;
  return {
    id: index,
    head,
    x,
    y,
    vx: 0,
    vy: 0,
    onGround: true,
    facing,
    kickTicks: 0,
    kickCooldown: 0,
    kickHeld: false,
    kickConnected: true,
    foot: {
      x: x + facing * CONFIG.player.footForwardOffset,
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
  const { heads, map, seed, barrierLayout, ...rest } = options;
  const headIds = Array.isArray(heads) ? heads : [];
  const layoutId =
    barrierLayout ||
    (seed !== undefined ? pickBarrierLayout(seed) : DEFAULT_BARRIER_LAYOUT);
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
    map: map || DEFAULT_MAP_ID,
    barrierLayout: layoutId,
    botDifficulty: null,
    players: [
      createPlayer(0, headIds[0] || DEFAULT_HEAD_ID),
      createPlayer(1, headIds[1] || DEFAULT_HEAD_ID),
    ],
    ball: createBall(),
    augments: createAugmentState(seed ?? CONFIG.augments.seed),
    events: [],
    warnings: [],
    ...rest,
  };
}

export function kickoffState(state) {
  const augments = resetAugments(state.augments);
  return {
    ...state,
    phase: PHASES.KICKOFF,
    resumePhase: null,
    lastScorer: null,
    barrierLayout: pickBarrierLayout(augments.rng, state.barrierLayout),
    players: [
      createPlayer(0, state.players?.[0]?.head || DEFAULT_HEAD_ID),
      createPlayer(1, state.players?.[1]?.head || DEFAULT_HEAD_ID),
    ],
    ball: createBall(),
    augments,
    events: [],
    warnings: [],
  };
}
