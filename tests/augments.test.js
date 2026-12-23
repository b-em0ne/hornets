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

test('freeze augment lasts 5s, blocks all controls and uses the ice image', () => {
  const freeze = AUGMENTS.find((augment) => augment.id === 'freeze');
  assert(freeze, 'freeze augment missing');
  assertEqual(freeze.name, 'Donma');
  assertEqual(freeze.duration, 5);
  assertEqual(freeze.icon, './assets/ice.png');
  assertEqual(freeze.blocks, ['left', 'right', 'jump', 'kick', 'fireShot']);
  assert(typeof freeze.effect === 'function', 'freeze effect should be a function');
});

test('first and later pickups are scheduled every 3s', () => {
  const TPS = CONFIG.loop.ticksPerSecond;
  assertEqual(A.firstSpawnMinSeconds, 3, 'first spawn min');
  assertEqual(A.firstSpawnMaxSeconds, 3, 'first spawn max');
  assertEqual(A.spawnMinSeconds, 3, 'regular spawn min');
  assertEqual(A.spawnMaxSeconds, 3, 'regular spawn max');
  for (const seed of [1, 2, 3, 12345, 987654321]) {
    const state = createMatch({ phase: 'playing', seed });
    const ticks = state.augments.spawnTicks;
    assert(
      ticks >= A.firstSpawnMinSeconds * TPS && ticks <= A.firstSpawnMaxSeconds * TPS,
      `first spawn ${ticks} ticks outside 3s for seed ${seed}`,
    );
  }
  let state = playing();
  state = {
    ...state,
    augments: { ...state.augments, spawnTicks: 1 },
    ball: { ...state.ball, x: 30, y: 100, vx: 0, vy: 0 },
  };
  const spawned = advance(state, IDLE_INPUTS);
  assert(spawned.augments.pickup, 'pickup should spawn');
  assert(
    spawned.augments.spawnTicks >= A.spawnMinSeconds * TPS &&
      spawned.augments.spawnTicks <= A.spawnMaxSeconds * TPS,
    'later pickup timer should use the 3s interval',
  );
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
  state = {
    ...state,
    augments: { ...state.augments, spawnTicks: 99999 },
    ball: { ...state.ball, x: 1200, y: 600, vx: 0, vy: 0 },
  };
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

test('ball pickup gives 5s freeze to the other player, refresh not stack', () => {
  const frozenAt = 5 * CONFIG.loop.ticksPerSecond;
  let state = withPickup(playing(), { augmentId: 'freeze', x: 400, y: 300 });
  state = {
    ...state,
    ball: { ...state.ball, x: 400, y: 300, vx: 0, vy: 0 },
    augments: { ...state.augments, lastToucher: 0 },
  };
  let next = advance(state, IDLE_INPUTS);
  assertEqual(next.augments.pickup, null, 'pickup should be consumed');
  assertEqual(next.augments.effects.length, 1, 'one effect expected');
  assertEqual(next.augments.effects[0].augmentId, 'freeze');
  assertEqual(next.augments.effects[0].target, 1, 'collector 0 should freeze player 1');
  assertEqual(next.augments.effects[0].ticksLeft, frozenAt);

  next = {
    ...next,
    ball: { ...next.ball, x: 400, y: 300, vx: 0, vy: 0 },
    augments: {
      ...next.augments,
      pickup: { augmentId: 'freeze', x: 400, y: 300, radius: A.pickupRadius, ttlTicks: 360 },
      lastToucher: 0,
    },
  };
  next = advance(next, IDLE_INPUTS);
  assertEqual(next.augments.effects.length, 1, 'freeze stacked');
  assertEqual(next.augments.effects[0].target, 1, 'collector 0 should still freeze player 1');
  assertEqual(next.augments.effects[0].ticksLeft, frozenAt, 'freeze timer was not refreshed');

  let reverse = withPickup(playing(), { augmentId: 'freeze', x: 400, y: 300 });
  reverse = {
    ...reverse,
    ball: { ...reverse.ball, x: 400, y: 300, vx: 0, vy: 0 },
    augments: { ...reverse.augments, lastToucher: 1 },
  };
  reverse = advance(reverse, IDLE_INPUTS);
  assertEqual(reverse.augments.effects[0].target, 0, 'collector 1 should freeze player 0');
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

test('freeze blocks moving, jumping, kicking and fire shot for 5s', () => {
  let state = playing();
  const startX = state.players[0].x;
  const startY = state.players[0].y;
  state = {
    ...state,
    augments: {
      ...state.augments,
      effects: [{ augmentId: 'freeze', target: 0, ticksLeft: 300 }],
    },
  };
  const allControls = { left: false, right: true, jump: true, kick: true, fireShot: true };
  let next = advance(state, [allControls, { ...IDLE }]);
  assertEqual(next.players[0].x, startX, 'frozen player moved horizontally');
  assertEqual(next.players[0].y, startY, 'frozen player jumped or fell');
  assertEqual(next.players[0].kickTicks, 0, 'frozen player started a kick');
  assertEqual(next.players[0].fireShotTicks, 0, 'frozen player started a fire shot');
  assertEqual(effectTicks(next, 'freeze', 0), 299);
  assert(hasEffect(next, 'freeze', 0));
  assertEqual(effectTicks(next, 'freeze', 1), 0, 'freeze leaked to the other player');

  let running = next;
  for (let i = 0; i < 298; i += 1) running = advance(running, IDLE_INPUTS);
  assert(hasEffect(running, 'freeze', 0), 'freeze expired early');
  running = advance(running, IDLE_INPUTS);
  assert(!hasEffect(running, 'freeze', 0), 'freeze did not expire after 300 ticks');

  const afterX = running.players[0].x;
  running = advance(running, [{ ...IDLE, right: true, jump: true }, { ...IDLE }]);
  assert(running.players[0].x > afterX, 'player could not move after freeze expired');
  assert(running.players[0].y < startY, 'player could not jump after freeze expired');
});

test('left input is blocked while frozen too', () => {
  let state = playing();
  const startX = state.players[0].x;
  state = {
    ...state,
    augments: {
      ...state.augments,
      effects: [{ augmentId: 'freeze', target: 0, ticksLeft: 300 }],
    },
  };
  const next = advance(state, [{ ...IDLE, left: true }, { ...IDLE }]);
  assertEqual(next.players[0].x, startX, 'frozen player moved left');
});

test('freeze pickup stops a moving target immediately and keeps them still', () => {
  let state = withPickup(playing(), { augmentId: 'freeze', x: 400, y: 300 });
  state = {
    ...state,
    players: state.players.map((p, i) => (i === 1 ? { ...p, vx: 360 } : p)),
    ball: { ...state.ball, x: 400, y: 300, vx: 0, vy: 0 },
    augments: { ...state.augments, lastToucher: 0 },
  };
  let next = advance(state, IDLE_INPUTS);
  assertEqual(next.augments.effects[0].target, 1);
  assertEqual(next.players[1].vx, 0, 'frozen target kept sliding');
  const stoppedX = next.players[1].x;
  const stoppedY = next.players[1].y;
  for (let i = 0; i < 30; i += 1) {
    next = advance(next, [{ ...IDLE }, { ...IDLE, left: true, jump: true, kick: true }]);
  }
  assertEqual(next.players[1].x, stoppedX, 'frozen target slid or walked');
  assertEqual(next.players[1].y, stoppedY, 'frozen target jumped');
  assertEqual(next.players[1].kickTicks, 0, 'frozen target kicked');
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

test('frozen bots stay completely idle for the whole freeze', () => {
  for (const difficulty of ['hard', 'expert']) {
    let state = createMatch({ phase: 'playing', seed: 5 });
    state = {
      ...state,
      players: state.players.map((p, i) =>
        i === 1 ? { ...p, x: 900, y: G - CONFIG.player.radius, vx: 0, vy: 0 } : p,
      ),
      ball: { ...state.ball, x: 960, y: G - CONFIG.player.radius + 40, vx: 0, vy: 0 },
      augments: {
        ...state.augments,
        effects: [{ augmentId: 'freeze', target: 1, ticksLeft: 300 }],
      },
    };
    const startX = state.players[1].x;
    const startY = state.players[1].y;
    const bot = createBot({ difficulty, playerIndex: 1, seed: 3 });
    for (let i = 0; i < 30; i += 1) {
      const input = bot.input(state);
      assertEqual(input, { left: false, right: false, jump: false, kick: false }, `${difficulty} bot input while frozen`);
      state = advance(state, [{ ...IDLE }, input]);
    }
    assertEqual(state.players[1].x, startX, `${difficulty} bot moved while frozen`);
    assertEqual(state.players[1].y, startY, `${difficulty} bot jumped while frozen`);
    assertEqual(state.players[1].kickTicks, 0, `${difficulty} bot kicked while frozen`);
    assertEqual(effectTicks(state, 'freeze', 1), 270);
  }
});

test('freeze ice image is a transparent 256x256 PNG cached by the service worker', async () => {
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node);
  let fs = null;
  let swSource = '';
  const fileUrl = new URL('../assets/ice.png', import.meta.url);
  let bytes;
  if (isNode) {
    fs = await import('node:fs');
    assert(fs.existsSync(fileUrl), './assets/ice.png is missing');
    bytes = fs.readFileSync(fileUrl);
    swSource = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  } else {
    const response = await fetch(fileUrl);
    assert(response.ok, `./assets/ice.png failed to load (${response.status})`);
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  for (let i = 0; i < pngSignature.length; i += 1) {
    assert(bytes[i] === pngSignature[i], './assets/ice.png is not a PNG');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assertEqual(view.getUint32(16), 256, 'ice.png width');
  assertEqual(view.getUint32(20), 256, 'ice.png height');
  assertEqual(bytes[25], 6, 'ice.png must be RGBA so the head shows through');

  if (isNode) {
    assert(swSource.includes("'./assets/ice.png'"), './assets/ice.png missing from sw.js APP_SHELL');
    const zlib = await import('node:zlib');
    const idats = [];
    let pos = 8;
    while (pos < bytes.length) {
      const length = view.getUint32(pos);
      const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
      if (type === 'IDAT') idats.push(bytes.subarray(pos + 8, pos + 8 + length));
      pos += 12 + length;
    }
    const raw = zlib.inflateSync(Buffer.concat(idats));
    const width = 256;
    const height = 256;
    const bpp = 4;
    const stride = width * bpp + 1;
    const paeth = (a, b, c) => {
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    };
    let prev = Buffer.alloc(width * bpp);
    let clearPixels = 0;
    let translucentPixels = 0;
    let opaquePixels = 0;
    let offset = 0;
    for (let y = 0; y < height; y += 1) {
      const filter = raw[offset];
      offset += 1;
      const row = Buffer.alloc(width * bpp);
      for (let x = 0; x < width * bpp; x += 1) {
        const value = raw[offset];
        offset += 1;
        const left = x >= bpp ? row[x - bpp] : 0;
        const up = prev[x];
        const upLeft = x >= bpp ? prev[x - bpp] : 0;
        let predictor = 0;
        if (filter === 1) predictor = left;
        else if (filter === 2) predictor = up;
        else if (filter === 3) predictor = (left + up) >> 1;
        else if (filter === 4) predictor = paeth(left, up, upLeft);
        row[x] = (value + predictor) & 255;
      }
      for (let x = 0; x < width; x += 1) {
        const alpha = row[x * bpp + 3];
        if (alpha === 0) clearPixels += 1;
        else if (alpha === 255) opaquePixels += 1;
        else translucentPixels += 1;
      }
      prev = row;
    }
    assert(translucentPixels > 10000, 'ice.png should be mostly translucent');
    assert(clearPixels > 1000, 'ice.png should have transparent corners');
    assert(opaquePixels < width * height * 0.2, 'ice.png should not be an opaque square');
  }
});
