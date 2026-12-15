import { CONFIG } from '../src/config.js';
import { stepPhysics } from '../src/physics.js';
import { createMatch } from '../src/game.js';
import { interpolatePlayer } from '../src/render.js';
import { test, assert, assertClose } from './harness.js';

const C = CONFIG;
const G = C.field.groundY;
const PR = C.player.radius;

const IDLE = { left: false, right: false, jump: false, kick: false };
const IDLE_INPUTS = [{ ...IDLE }, { ...IDLE }];

function playing(p1x, p2x) {
  const state = createMatch({ phase: 'playing' });
  return {
    ...state,
    players: state.players.map((player, index) => ({
      ...player,
      x: index === 0 ? p1x : p2x,
      y: G - PR,
      vx: 0,
      vy: 0,
      onGround: true,
      prevInput: { ...IDLE },
    })),
    // Keep the ball up in the air and away from both players for these tests.
    ball: { ...state.ball, x: 640, y: 160, vx: 0, vy: 0 },
  };
}

function jumpRun(state, holdTicks) {
  let next = state;
  let apex = Infinity;
  let airTicks = 0;
  let started = false;

  for (let tick = 0; tick < 400; tick += 1) {
    const input =
      tick < holdTicks
        ? [{ ...IDLE, jump: true }, { ...IDLE }]
        : IDLE_INPUTS;
    next = stepPhysics(next, input);
    const player = next.players[0];
    apex = Math.min(apex, player.y);
    if (!player.onGround) {
      airTicks += 1;
      started = true;
    } else if (started) {
      break;
    }
  }
  return { apex, airTicks };
}

test('running toward the opponent reaches full speed without pushing them', () => {
  let state = playing(300, 1100);
  const startX = state.players[0].x;
  const opponentStart = state.players[1].x;
  const input = [{ ...IDLE, right: true }, { ...IDLE }];

  for (let i = 0; i < 60; i += 1) state = stepPhysics(state, input);

  assertClose(
    state.players[0].vx,
    C.player.moveSpeed,
    1,
    'player never reached the configured move speed',
  );
  assert(
    state.players[0].x - startX > 250,
    `player only travelled ${(state.players[0].x - startX).toFixed(1)} px in one second`,
  );
  assertClose(state.players[1].vx, 0, 0.5, 'opponent gained velocity without being touched');
  assertClose(state.players[1].x, opponentStart, 0.5, 'opponent drifted without being touched');
});

test('jump height and air time do not depend on where the opponent stands', () => {
  const results = [1100, 700, 500 + PR * 2 + 20, 500 + PR * 2 + 4].map((opponentX) => {
    let state = playing(500, opponentX);
    return { opponentX, ...jumpRun(state, 1) };
  });

  const reference = results[0];
  for (const result of results) {
    assertClose(
      result.airTicks,
      reference.airTicks,
      1,
      `air time changed with the opponent at x=${result.opponentX}`,
    );
    assertClose(
      result.apex,
      reference.apex,
      0.5,
      `jump height changed with the opponent at x=${result.opponentX}`,
    );
  }
});

test('releasing jump gives a shorter hop than holding it', () => {
  const tap = jumpRun(playing(500, 1100), 3);
  const hold = jumpRun(playing(500, 1100), 200);

  assert(tap.airTicks > 0, 'tap did not jump at all');
  assert(
    tap.airTicks < hold.airTicks - 5,
    `tap air time ${tap.airTicks} should be clearly shorter than hold ${hold.airTicks}`,
  );
  assert(
    hold.apex < tap.apex - 20,
    `held jump should be higher (tap apex ${tap.apex.toFixed(1)}, hold ${hold.apex.toFixed(1)})`,
  );
  assertClose(hold.apex, G - PR - 173, 6, 'held jump height changed unexpectedly');
});

test('grounded heads can enter the goal net on both sides', () => {
  const W = C.world.width;
  const DEPTH = C.field.goalDepth;
  const R = C.player.radius;
  const INSET = C.player.wallInset;

  let state = playing(R + INSET + 20, 900);
  state = { ...state, ball: { ...state.ball, x: 640, y: 100, vx: 0, vy: 0 } };
  for (let i = 0; i < 120; i += 1) {
    state = stepPhysics(state, [{ ...IDLE, left: true }, { ...IDLE }]);
  }
  assert(state.players[0].x < 0, `left head should enter the net, x=${state.players[0].x}`);
  assert(
    state.players[0].x >= -DEPTH + R + INSET - 0.5,
    `left head escaped the back of the net, x=${state.players[0].x}`,
  );

  state = playing(300, W - R - INSET - 20);
  state = { ...state, ball: { ...state.ball, x: 640, y: 100, vx: 0, vy: 0 } };
  for (let i = 0; i < 120; i += 1) {
    state = stepPhysics(state, [{ ...IDLE }, { ...IDLE, right: true }]);
  }
  assert(state.players[1].x > W, `right head should enter the net, x=${state.players[1].x}`);
  assert(
    state.players[1].x <= W + DEPTH - R - INSET + 0.5,
    `right head escaped the back of the net, x=${state.players[1].x}`,
  );
});

test('heads above the crossbar stay out of the net and under the bar inside it', () => {
  const R = C.player.radius;
  const INSET = C.player.wallInset;
  const GOAL_TOP = G - C.field.goalMouthHeight;
  const clearY = GOAL_TOP + R;

  // Mid-air above the crossbar: the goal line still blocks the head.
  let state = playing(R + INSET + 8, 900);
  state = {
    ...state,
    players: state.players.map((player, index) =>
      index === 0
        ? { ...player, y: clearY - 100, vy: 0, onGround: false }
        : player,
    ),
    ball: { ...state.ball, x: 640, y: 100, vx: 0, vy: 0 },
  };
  for (let i = 0; i < 10; i += 1) {
    state = stepPhysics(state, [{ ...IDLE, left: true }, { ...IDLE }]);
  }
  assert(
    state.players[0].x >= R + INSET - 0.5,
    `head entered the net above the crossbar, x=${state.players[0].x}`,
  );

  // Inside the net a full jump bumps the crossbar instead of leaving the net.
  state = playing(-30, 900);
  state = { ...state, ball: { ...state.ball, x: 640, y: 100, vx: 0, vy: 0 } };
  for (let i = 0; i < 80; i += 1) {
    state = stepPhysics(state, [{ ...IDLE, jump: true }, { ...IDLE }]);
  }
  assert(state.players[0].x < 0, 'head should stay in the net');
  assert(
    state.players[0].y >= clearY - 0.5,
    `head jumped through the crossbar, y=${state.players[0].y}`,
  );
});

test('feet are interpolated with the head while jumping', () => {
  const prevP = {
    x: 100,
    y: 400,
    facing: 1,
    foot: { x: 124, y: 422, swing: 0, active: false },
  };
  const p = {
    x: 100,
    y: 380,
    facing: 1,
    foot: { x: 124, y: 402, swing: 0, active: false },
  };

  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const pose = interpolatePlayer(prevP, p, t);
    assertClose(
      pose.foot.y - pose.y,
      22,
      1e-9,
      `shoe offset changed at t=${t}; it would wobble relative to the head`,
    );
    assertClose(pose.foot.x - pose.x, 24, 1e-9, `shoe x offset changed at t=${t}`);
    assertClose(pose.y, 400 - 20 * t, 1e-9, 'head was not interpolated');
  }
});
