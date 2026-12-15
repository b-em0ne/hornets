import { CONFIG } from '../src/config.js';
import { stepPhysics } from '../src/physics.js';
import { createMatch } from '../src/game.js';
import { test, assert } from './harness.js';

const C = CONFIG;
const G = C.field.groundY;
const W = C.world.width;
const DEPTH = C.field.goalDepth;
const R = C.ball.radius;
const PR = C.player.radius;

const IDLE = { left: false, right: false, jump: false, kick: false };
const IDLE_INPUTS = [{ ...IDLE }, { ...IDLE }];

function playing() {
  return createMatch({ phase: 'playing' });
}

function moveBall(state, patch) {
  return { ...state, ball: { ...state.ball, ...patch } };
}

function movePlayer(state, index, patch) {
  const players = state.players.map((player, i) =>
    i === index ? { ...player, ...patch, prevInput: { ...player.prevInput } } : player,
  );
  return { ...state, players };
}

function assertBallInside(ball, label) {
  assert(
    ball.x >= -DEPTH - 0.5 && ball.x <= W + DEPTH + 0.5,
    `${label}: ball left the field horizontally at x=${ball.x.toFixed(1)}`,
  );
  assert(
    ball.y >= C.field.ceilingY - 0.5 && ball.y <= G + 0.5,
    `${label}: ball left the field vertically at y=${ball.y.toFixed(1)}`,
  );
  assert(
    Number.isFinite(ball.vx) && Number.isFinite(ball.vy),
    `${label}: ball velocity is not finite`,
  );
}

test('squeezed ball is pushed out upwards, never through the floor', () => {
  let state = playing();
  // Both heads start touching the ball; both then press inwards and jump.
  const gap = PR + 4;
  state = movePlayer(state, 0, { x: 650 - gap, y: G - PR, vx: 0, vy: 0 });
  state = movePlayer(state, 1, { x: 650 + gap, y: G - PR, vx: 0, vy: 0 });
  state = moveBall(state, { x: 650, y: G - R - 12, vx: 0, vy: 0 });

  let highest = state.ball.y;
  for (let tick = 0; tick < 300; tick += 1) {
    state = stepPhysics(state, [
      { left: false, right: true, jump: tick % 45 === 0, kick: false },
      { left: true, right: false, jump: tick % 45 === 22, kick: false },
    ]);
    assertBallInside(state.ball, `squeeze tick ${tick}`);
    highest = Math.min(highest, state.ball.y);
  }

  assert(
    highest < G - R - 20,
    `ball was never popped upwards (highest centre ${highest.toFixed(1)})`,
  );
  assert(
    state.warnings.length === 0,
    `safety net had to intervene: ${state.warnings.join('; ')}`,
  );
});

test('a player landing on the ball cannot drive it through the floor', () => {
  let state = playing();
  state = movePlayer(state, 0, { x: 640, y: 320, vy: 700, onGround: false });
  state = movePlayer(state, 1, { x: 1150, y: G - PR, vx: 0, vy: 0 });
  state = moveBall(state, { x: 640, y: G - R, vx: 0, vy: 0 });

  for (let tick = 0; tick < 180; tick += 1) {
    state = stepPhysics(state, IDLE_INPUTS);
    assertBallInside(state.ball, `landing tick ${tick}`);
  }
  assert(
    state.warnings.length === 0,
    `safety net had to intervene: ${state.warnings.join('; ')}`,
  );
});

test('players cannot overlap, even when one is pinned against a wall', () => {
  let state = playing();
  state = movePlayer(state, 0, { x: 40, y: G - PR, vx: 0, vy: 0 });
  state = movePlayer(state, 1, { x: 130, y: G - PR, vx: 0, vy: 0 });

  const minDist = PR * 2;
  for (let tick = 0; tick < 240; tick += 1) {
    state = stepPhysics(state, [
      { left: true, right: false, jump: false, kick: false },
      { left: true, right: false, jump: tick % 60 === 0, kick: false },
    ]);
    const a = state.players[0];
    const b = state.players[1];
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    assert(
      distance >= minDist - 0.5,
      `players overlapped at tick ${tick}: distance ${distance.toFixed(1)} < ${minDist}`,
    );
  }
});

test('a ball placed outside the arena is returned and a warning is recorded', () => {
  let state = playing();
  state = moveBall(state, { x: W + DEPTH + 40, y: G + 30, vx: 900, vy: 300 });
  state = stepPhysics(state, IDLE_INPUTS);

  assertBallInside(state.ball, 'safety net');
  assert(state.warnings.length > 0, 'the safety net did not record a warning');
});
