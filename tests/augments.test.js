import { CONFIG } from '../src/config.js';
import { AUGMENTS, effectTicks, hasEffect } from '../src/augments.js';
import { createBot } from '../src/bot.js';
import { advance, createMatch, TIMING } from '../src/game.js';
import { test, assert, assertEqual } from './harness.js';

const IDLE = { left: false, right: false, jump: false, kick: false };
const IDLE_INPUTS = [{ ...IDLE }, { ...IDLE }];
const G = CONFIG.field.groundY;
const R = CONFIG.ball.radius;
const A = CONFIG.augments;

function step(state, ticks, inputs = IDLE_INPUTS) {
  let next = state;
  for (let i = 0; i < ticks; i += 1) next = advance(next, inputs);
  return next;
}

function playing() {
  return createMatch({ phase: 'playing', seed: 12345 });
}

function withPickup(state, patch = {}) {
  return {
    ...state,
    augments: {
      ...state.augments,
      pickup: {
        augmentId: 'injury',
        x: 400,
        y: 300,
        radius: A.pickupRadius,
        ttlTicks: 360,
        ...patch,
      },
    },
  };
}

test('augment list is data-driven and injury lasts 10s', () => {
  const injury = AUGMENTS.find((augment) => augment.id === 'injury');
  assert(injury, 'injury augment missing');
  assertEqual(injury.name, 'Sakatlık');
  assert(injury.duration === 10, 'injury duration should be 10s');
  assert(typeof injury.effect === 'function', 'injury effect should be a function');
  assert('icon' in injury, 'optional icon field missing');
});

test('pickup spawns in safe airspace after scheduled delay, only during play', () => {
  let state = playing();
  state = {
    ...state,
    augments: { ...state.augments, spawnTicks: 1 },
    ball: { ...state.ball, x: 30, y: 100, vx: 0, vy: 0 },
  };
  let next = advance(state, IDLE_INPUTS);
  const pickup = next.augments.pickup;
  assert(pickup, 'pickup should spawn when timer expires');
  assert(pickup.x >= A.bounds.minX && pickup.x <= A.bounds.maxX, 'pickup x outside safe bounds');
  assert(pickup.y >= A.bounds.minY && pickup.y <= A.bounds.maxY, 'pickup y outside safe bounds');
  assertEqual(pickup.ttlTicks, A.pickupTtlSeconds * CONFIG.loop.ticksPerSecond);

  let kickoff = createMatch({ phase: 'kickoff', seed: 1 });
  kickoff = { ...kickoff, augments: { ...kickoff.augments, spawnTicks: 1 } };
  kickoff = step(kickoff, TIMING.kickoffTicks);
  assertEqual(kickoff.augments.pickup, null, 'spawned during kickoff');
  assertEqual(kickoff.augments.spawnTicks, 1, 'spawn timer ran during kickoff');

  let over = createMatch({ phase: 'gameover', seed: 1 });
  over = { ...over, augments: { ...over.augments, spawnTicks: 1 } };
  over = step(over, 10);
  assertEqual(over.augments.pickup, null, 'spawned after final whistle');
});

test('uncollected pickup disappears after 6 seconds', () => {
  let state = withPickup(playing(), { x: 300, y: 200 });
  state = { ...state, ball: { ...state.ball, x: 1200, y: 600, vx: 0, vy: 0 } };
  const ttl = A.pickupTtlSeconds * CONFIG.loop.ticksPerSecond;
  state = step(state, ttl - 1);
  assert(state.augments.pickup, 'pickup vanished too early');
  state = step(state, 1);
  assertEqual(state.augments.pickup, null, 'pickup did not expire on time');
});

test('spawns are reproducible from the state seed', () => {
  const make = () => {
    let state = createMatch({ phase: 'playing', seed: 777 });
    state = {
      ...state,
      augments: { ...state.augments, spawnTicks: 1 },
      ball: { ...state.ball, x: 30, y: 100, vx: 0, vy: 0 },
    };
    return advance(state, IDLE_INPUTS).augments.pickup;
  };
  assertEqual(make(), make(), 'same seed produced different spawns');
});

test('ball pickup gives injury to the other player, refresh not stack', () => {
  let state = withPickup(playing(), { x: 400, y: 300 });
  state = {
    ...state,
    ball: { ...state.ball, x: 400, y: 300, vx: 0, vy: 0 },
    augments: { ...state.augments, lastToucher: 0 },
  };
  let next = advance(state, IDLE_INPUTS);
  assertEqual(next.augments.pickup, null, 'pickup should be consumed');
  assertEqual(next.augments.effects.length, 1, 'one effect expected');
  assertEqual(next.augments.effects[0].target, 1, 'collector 0 should injure player 1');
  assertEqual(next.augments.effects[0].ticksLeft, 10 * CONFIG.loop.ticksPerSecond);

  next = {
    ...next,
    ball: { ...next.ball, x: 400, y: 300, vx: 0, vy: 0 },
    augments: {
      ...next.augments,
      pickup: { augmentId: 'injury', x: 400, y: 300, radius: A.pickupRadius, ttlTicks: 360 },
      lastToucher: 0,
    },
  };
  next = advance(next, IDLE_INPUTS);
  assertEqual(next.augments.effects.length, 1, 'injury stacked');
  assertEqual(next.augments.effects[0].ticksLeft, 10 * CONFIG.loop.ticksPerSecond);
});

test('pickup with no last toucher is consumed with no effect', () => {
  let state = withPickup(playing(), { x: 400, y: 300 });
  state = {
    ...state,
    ball: { ...state.ball, x: 400, y: 300, vx: 0, vy: 0 },
    augments: { ...state.augments, lastToucher: null },
  };
  const next = advance(state, IDLE_INPUTS);
  assertEqual(next.augments.pickup, null);
  assertEqual(next.augments.effects, []);
});

test('injury blocks kick for 10s but allows moving and jumping', () => {
  let state = playing();
  state = {
    ...state,
    augments: {
      ...state.augments,
      effects: [{ augmentId: 'injury', target: 0, ticksLeft: 600 }],
    },
  };
  const startX = state.players[0].x;
  const startY = state.players[0].y;
  let next = advance(state, [{ left: false, right: true, jump: true, kick: true }, { ...IDLE }]);
  assertEqual(next.players[0].kickTicks, 0, 'injured player kicked');
  assert(next.players[0].x > startX, 'injured player could not move');
  assert(next.players[0].y < startY, 'injured player could not jump');
  assertEqual(effectTicks(next, 'injury', 0), 599);
  assert(hasEffect(next, 'injury', 0));

  let running = next;
  for (let i = 0; i < 598; i += 1) running = advance(running, IDLE_INPUTS);
  assert(hasEffect(running, 'injury', 0), 'injury expired early');
  running = advance(running, IDLE_INPUTS);
  assert(!hasEffect(running, 'injury', 0), 'injury did not expire after 600 ticks');
});

test('goal and following kickoff reset pickup, effects and last toucher', () => {
  let state = playing();
  state = {
    ...state,
    ball: { ...state.ball, x: 1290, y: 600, vx: 400, vy: 0 },
    augments: {
      ...state.augments,
      pickup: { augmentId: 'injury', x: 400, y: 300, radius: A.pickupRadius, ttlTicks: 360 },
      effects: [{ augmentId: 'injury', target: 0, ticksLeft: 300 }],
      lastToucher: 1,
    },
  };
  state = advance(state, IDLE_INPUTS);
  assertEqual(state.phase, 'goal');
  assertEqual(state.augments.pickup, null);
  assertEqual(state.augments.effects, []);
  assertEqual(state.augments.lastToucher, null);
  state = step(state, TIMING.goalPauseTicks);
  assertEqual(state.phase, 'kickoff');
  assertEqual(state.augments.pickup, null);
  assertEqual(state.augments.effects, []);
  assertEqual(state.augments.lastToucher, null);
});

test('bot kick input is ignored while injured', () => {
  const preset = {
    reactionTicks: 0,
    predictionSeconds: 0,
    mistakeChance: 0,
    idleChance: 0,
    mistakeRange: 0,
    deadzone: 0,
    standOff: 0.5,
    jumpChance: 0,
    blockChance: 0,
    kickChance: 1,
    kickRange: 1,
  };
  let state = createMatch({ phase: 'playing', seed: 5 });
  state = {
    ...state,
    players: state.players.map((p, i) => (i === 1 ? { ...p, x: 900, y: G - CONFIG.player.radius } : p)),
    ball: { ...state.ball, x: 960, y: G - CONFIG.player.radius + 40, vx: 0, vy: 0 },
    augments: {
      ...state.augments,
      effects: [{ augmentId: 'injury', target: 1, ticksLeft: 600 }],
    },
  };
  const bot = createBot({ difficulty: 'beginner', playerIndex: 1, seed: 3, preset });
  let kicked = false;
  for (let i = 0; i < 30; i += 1) {
    const input = bot.input(state);
    if (input.kick) kicked = true;
    state = advance(state, [IDLE, input]);
  }
  assert(!kicked, 'injured bot tried to kick');
  assertEqual(state.players[1].kickTicks, 0, 'injured bot started a kick');
});
