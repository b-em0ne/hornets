import { CONFIG } from '../src/config.js';
import { stepPhysics } from '../src/physics.js';
import { createMatch } from '../src/game.js';
import { test, assert, assertClose, assertEqual } from './harness.js';

const C = CONFIG;
const G = C.field.groundY;
const GOAL_TOP = G - C.field.goalMouthHeight;
const DEPTH = C.field.goalDepth;
const R = C.ball.radius;

const IDLE = { left: false, right: false, jump: false, kick: false };
const IDLE_INPUTS = [{ ...IDLE }, { ...IDLE }];

function playing(overrides = {}) {
  return { ...createMatch({ phase: 'playing' }), ...overrides };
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

function run(state, ticks, inputs = IDLE_INPUTS) {
  let next = state;
  for (let i = 0; i < ticks; i += 1) next = stepPhysics(next, inputs);
  return next;
}

function speedOf(body) {
  return Math.sqrt(body.vx * body.vx + body.vy * body.vy);
}

test('ball falls and settles on the ground', () => {
  const state = run(moveBall(playing(), { x: 640, y: 300 }), 400);
  assertClose(state.ball.y, G - R, 1.5, 'ball should rest on the ground');
  assert(Math.abs(state.ball.vy) < C.ball.restSpeed, 'ball vertical speed should settle');
});

test('fast ball bounces off the side wall without tunnelling', () => {
  let state = moveBall(playing(), { x: 300, y: 200, vx: -C.ball.maxSpeed });
  let minX = state.ball.x;
  for (let i = 0; i < 60; i += 1) {
    state = stepPhysics(state, IDLE_INPUTS);
    minX = Math.min(minX, state.ball.x);
  }
  assert(minX >= R - 0.5, `ball centre passed the wall: min x ${minX}`);
  assert(state.ball.x > 0, 'ball should return into the field');
});

test('fast falling ball does not tunnel through the ground', () => {
  let state = moveBall(playing(), { x: 600, y: 120, vy: C.ball.maxSpeed });
  let maxY = state.ball.y;
  for (let i = 0; i < 60; i += 1) {
    state = stepPhysics(state, IDLE_INPUTS);
    maxY = Math.max(maxY, state.ball.y);
  }
  assert(maxY <= G - R + 0.5, `ball sank into the ground: max y ${maxY}`);
});

test('ball cannot pass through the goal crossbar', () => {
  let state = moveBall(playing(), { x: -DEPTH / 2, y: GOAL_TOP - 120, vy: 900 });
  for (let i = 0; i < 90; i += 1) {
    state = stepPhysics(state, IDLE_INPUTS);
    if (state.ball.x < -2) {
      assert(
        state.ball.y <= GOAL_TOP - R + 1.5,
        `ball went through the crossbar at tick ${i}: y=${state.ball.y}`,
      );
    }
  }
  assert(state.ball.y <= GOAL_TOP + 2, 'ball must stay above the crossbar');
});

test('crossbar front edge bounces grazing shots back into play', () => {
  let state = moveBall(playing(), { x: 80, y: GOAL_TOP + 5, vx: -600, vy: 0 });
  let minX = state.ball.x;
  for (let i = 0; i < 120; i += 1) {
    state = stepPhysics(state, IDLE_INPUTS);
    minX = Math.min(minX, state.ball.x);
  }
  assert(minX >= -R, `ball squeezed through the crossbar to x=${minX.toFixed(1)}`);
  assert(state.ball.x > 0, 'grazing shot should bounce back into the field');
});

test('ball speed is capped by config', () => {
  let state = moveBall(playing(), { x: 300, y: 300, vx: 6000, vy: -4000 });
  state = stepPhysics(state, IDLE_INPUTS);
  assert(speedOf(state.ball) <= C.ball.maxSpeed + 1, 'speed cap not applied');
});

test('two heads cannot pin the ball', () => {
  let state = playing();
  state = movePlayer(state, 0, { x: 600, y: G - C.player.radius });
  state = movePlayer(state, 1, { x: 600 + C.player.radius * 2, y: G - C.player.radius });
  state = moveBall(state, { x: 600 + C.player.radius, y: G - C.player.radius, vx: 0, vy: 0 });

  state = run(state, 20);
  for (let i = 0; i < 2; i += 1) {
    const player = state.players[i];
    const dist = Math.hypot(state.ball.x - player.x, state.ball.y - player.y);
    assert(
      dist >= R + C.player.radius - 1,
      `ball still inside player ${i} after 20 ticks (distance ${dist.toFixed(1)})`,
    );
  }
  assert(Number.isFinite(state.ball.x) && Number.isFinite(state.ball.y), 'ball position broke');
});

test('ball resting on the crossbar is nudged free', () => {
  let state = moveBall(playing(), {
    x: -DEPTH / 2,
    y: GOAL_TOP - R,
    vx: 0,
    vy: 0,
  });
  state = run(state, C.ball.stuck.ticksBeforeNudge + 30);
  const moved = Math.abs(state.ball.x + DEPTH / 2) > 2;
  assert(moved || speedOf(state.ball) > 60, 'ball stayed balanced on the crossbar');
});

test('kick launches the ball forward and upward', () => {
  let state = playing();
  state = movePlayer(state, 0, { x: 500, facing: 1 });
  state = movePlayer(state, 1, { x: 1150 });
  state = moveBall(state, { x: 580, y: G - C.player.radius - 20, vx: 0, vy: 0 });
  const startX = state.ball.x;

  // Hold the kick long enough to swing through the active window, then release.
  for (let i = 0; i < 4; i += 1) {
    state = stepPhysics(state, [{ ...IDLE, kick: true }, { ...IDLE }]);
  }
  let minVy = state.ball.vy;
  for (let i = 0; i < 12; i += 1) {
    state = stepPhysics(state, IDLE_INPUTS);
    minVy = Math.min(minVy, state.ball.vy);
  }

  assert(state.ball.vx > 150, `kick did not push the ball forward (vx ${state.ball.vx})`);
  assert(minVy < -150, `kick should lift the ball (min vy ${minVy})`);
  assert(state.ball.x > startX + 80, 'ball should travel forward');
});

test('simulation is deterministic for identical inputs', () => {
  function scripted(tick, player) {
    const phase = (tick + player * 13) % 90;
    return {
      left: phase > 60,
      right: phase > 15 && phase < 55,
      jump: (tick + player * 7) % 47 === 0,
      kick: (tick + player * 11) % 31 === 0,
    };
  }

  function simulate() {
    let state = playing();
    for (let tick = 0; tick < 420; tick += 1) {
      state = stepPhysics(state, [scripted(tick, 0), scripted(tick, 1)]);
    }
    return state;
  }

  assertEqual(simulate(), simulate(), 'two identical runs diverged');
});

test('state survives a JSON round-trip', () => {
  let state = playing();
  for (let i = 0; i < 180; i += 1) {
    state = stepPhysics(state, [
      { ...IDLE, right: i % 30 < 15, kick: i % 19 === 0 },
      { ...IDLE, left: i % 40 < 20 },
    ]);
  }
  assertEqual(JSON.parse(JSON.stringify(state)), state, 'state is not plain JSON');
});

test('long simulation stays finite and inside the arena', () => {
  let state = playing();
  for (let i = 0; i < 1500; i += 1) {
    state = stepPhysics(state, [
      { left: i % 50 > 25, right: i % 50 <= 25, jump: i % 37 === 0, kick: i % 23 === 0 },
      { left: i % 60 > 30, right: i % 60 <= 30, jump: i % 41 === 0, kick: i % 29 === 0 },
    ]);
    const b = state.ball;
    assert(Number.isFinite(b.x) && Number.isFinite(b.y), `ball broke at tick ${i}`);
    assert(Number.isFinite(b.vx) && Number.isFinite(b.vy), `ball velocity broke at tick ${i}`);
    assert(b.x > -DEPTH - R - 5 && b.x < C.world.width + DEPTH + R + 5, `ball escaped at tick ${i}`);
    assert(b.y >= C.field.ceilingY + R - 5, `ball escaped through the ceiling at tick ${i}`);
    assert(b.y <= G + 2, `ball fell through the ground at tick ${i}`);
  }
});
