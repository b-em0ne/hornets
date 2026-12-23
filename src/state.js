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

const INPUT_IDLE = Object.freeze({
  left: false,
  right: false,
  jump: false,
  kick: false,
  fireShot: false,
});

export function createPlayer(index, head = DEFAULT_HEAD_ID, headTint = null) {
  const facing = index === 0 ? 1 : -1;
  const x = W / 2 + (index === 0 ? -1 : 1) * CONFIG.player.kickoffInset;
  const y = G - CONFIG.player.radius;
  return {
    id: index,
    head,
    headTint,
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
    fireShotTicks: 0,
    fireShotCooldown: 0,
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
    fireTicks: 0,
    ...overrides,
  };
}

export function createMatchState(options = {}) {
  const { heads, headTints, map, seed, barrierLayout, ...rest } = options;
  const headIds = Array.isArray(heads) ? heads : [];
  const tints = Array.isArray(headTints) ? headTints : [];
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
    goldenGoalEnabled: true,
    goldenGoalLimitTicks: null,
    goldenGoalTicks: 0,
    score: [0, 0],
    lastScorer: null,
    winner: null,
    mode: 'local',
    map: map || DEFAULT_MAP_ID,
    mapName: null,
    teamNames: null,
    background: null,
    barrierLayout: layoutId,
    barrierLocked: false,
    botDifficulty: null,
    players: [
      createPlayer(0, headIds[0] || DEFAULT_HEAD_ID, tints[0] || null),
      createPlayer(1, headIds[1] || DEFAULT_HEAD_ID, tints[1] || null),
    ],
    ball: createBall(),
    augments: createAugmentState(seed ?? CONFIG.augments.seed),
    sfx: { touch: 0, kick: 0 },
    events: [],
    warnings: [],
    ...rest,
  };
}

export function kickoffState(state) {
  const augments = resetAugments(state.augments);
  const previous = Array.isArray(state.players) ? state.players : [];
  return {
    ...state,
    phase: PHASES.KICKOFF,
    resumePhase: null,
    lastScorer: null,
    barrierLayout: state.barrierLocked
      ? state.barrierLayout
      : pickBarrierLayout(augments.rng, state.barrierLayout),
    players: [0, 1].map((index) => {
      const prior = previous[index];
      const player = createPlayer(
        index,
        prior?.head || DEFAULT_HEAD_ID,
        prior?.headTint || null,
      );
      return {
        ...player,
        fireShotCooldown: Math.max(0, Math.round(prior?.fireShotCooldown || 0)),
      };
    }),
    ball: createBall(),
    augments,
    events: [],
    warnings: [],
  };
}
