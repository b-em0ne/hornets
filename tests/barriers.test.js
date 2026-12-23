import { CONFIG } from '../src/config.js';
import {
  circleHitsBarrier,
  getBarrierLayouts,
  getBarrierRects,
  highestHeadTopY,
  maxBarrierBottomY,
  pickBarrierLayout,
  validateBarrierLayout,
} from '../src/barriers.js';
import { advance, createMatch, TIMING } from '../src/game.js';
import { stepPhysics } from '../src/physics.js';
import { test, assert, assertClose, assertEqual } from './harness.js';

const C = CONFIG;
const IDLE = { left: false, right: false, jump: false, kick: false };
const IDLE_INPUTS = [{ ...IDLE }, { ...IDLE }];

test('barrier reach limit is computed from jump, gravity and head radius', () => {
  const jumpHeight = (C.player.jumpSpeed ** 2) / (2 * C.player.gravity);
  const expectedTop = C.field.groundY - C.player.radius * 2 - jumpHeight;
  assertClose(highestHeadTopY(), expectedTop, 1e-9, 'highest head top');
  assertClose(
    maxBarrierBottomY(),
    expectedTop - C.barriers.barrierReachMargin,
    1e-9,
    'reach-safe barrier bottom',
  );
  assertEqual(C.barriers.barrierReachMargin, 40);
});

test('shipped barrier layouts obey reach, ceiling, gap and symmetry rules', () => {
  const warns = [];
  const layouts = getBarrierLayouts();
  assert(layouts.length > 3, 'expected more barrier layout types');
  for (const layout of layouts) {
    const issues = validateBarrierLayout(layout, CONFIG, (msg) => warns.push(msg));
    assertEqual(issues, [], `${layout.id} should be valid`);
  }
  assertEqual(warns, []);
});

test('validation logs a warning when a barrier dips into head reach', () => {
  const warnings = [];
  const bad = {
    id: 'bad',
    barriers: [{ x: 490, y: 300, width: 300, height: 40 }],
  };
  const issues = validateBarrierLayout(bad, CONFIG, (msg) => warnings.push(msg));
  assert(issues.length > 0, 'invalid barrier not rejected');
  assert(warnings.length === 1 && /breaks the barrier rule/.test(warnings[0]));
});

test('layout choice is seeded and reproducible, every layout is reachable', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 200; seed += 1) {
    const a = pickBarrierLayout(seed);
    const b = pickBarrierLayout(seed);
    assertEqual(a, b, 'same seed picked different barrier layouts');
    seen.add(a);
  }
  const ids = getBarrierLayouts().map((layout) => layout.id);
  for (const id of ids) assert(seen.has(id), `${id} unreachable`);
  assertEqual(pickBarrierLayout(7, 'barrier1') === 'barrier1', false);
  const stateA = createMatch({ phase: 'playing', seed: 99 });
  const stateB = createMatch({ phase: 'playing', seed: 99 });
  assertEqual(stateA.barrierLayout, stateB.barrierLayout);
  assertEqual(createMatch({ phase: 'playing' }).barrierLayout, 'none');
});

test('barrier layout changes after every goal and stays deterministic', () => {
  function scoreGoal(state) {
    const next = {
      ...state,
      ball: {
        ...state.ball,
        x: CONFIG.world.width + CONFIG.field.goalLineInset + 1,
        y: 600,
        vx: 0,
        vy: 0,
      },
    };
    let after = advance(next, IDLE_INPUTS);
    for (let i = 0; i < TIMING.goalPauseTicks; i += 1) after = advance(after, IDLE_INPUTS);
    return after;
  }

  const start = createMatch({ phase: 'playing', seed: 123, barrierLayout: 'barrier1' });
  const first = scoreGoal(start);
  assertEqual(first.phase, 'kickoff', 'kickoff after goal');
  assert(first.barrierLayout !== start.barrierLayout, 'barrier layout did not change');
  const second = scoreGoal({ ...first, phase: 'playing' });
  assert(second.barrierLayout !== first.barrierLayout, 'barrier layout repeated after goal');

  const again = scoreGoal(start);
  assertEqual(first.barrierLayout, again.barrierLayout, 'goal layout not deterministic');
  assertEqual(second.barrierLayout, scoreGoal({ ...first, phase: 'playing' }).barrierLayout);

  // Across a long match, repeated goals reach every layout.
  const seen = new Set([start.barrierLayout, first.barrierLayout]);
  let current = second;
  for (let i = 0; i < 200; i += 1) {
    seen.add(current.barrierLayout);
    current = scoreGoal({ ...current, phase: 'playing' });
  }
  seen.add(current.barrierLayout);
  assertEqual(seen.size, getBarrierLayouts().length, 'all barrier layouts should appear');
});

test('ball bounces off a barrier while players ignore barriers', () => {
  let state = createMatch({ phase: 'playing', barrierLayout: 'barrier1' });
  const rect = getBarrierRects('barrier1')[0];
  const R = C.ball.radius;
  state = {
    ...state,
    ball: { ...state.ball, x: rect.x + rect.width / 2, y: rect.y + rect.height + 90, vx: 0, vy: -900 },
  };
  let minY = state.ball.y;
  let bounced = false;
  for (let i = 0; i < 80; i += 1) {
    state = stepPhysics(state, IDLE_INPUTS);
    minY = Math.min(minY, state.ball.y);
    if (state.ball.vy > 0) bounced = true;
  }
  assert(minY >= rect.y + rect.height + R - 1, `ball tunnelled through barrier to y=${minY}`);
  assert(bounced, 'ball did not bounce off barrier');

  // A player jumping under the barrier is never blocked or pushed by it.
  let playerState = createMatch({ phase: 'playing', barrierLayout: 'barrier1' });
  playerState = {
    ...playerState,
    players: playerState.players.map((p, i) => ({
      ...p,
      x: i === 0 ? rect.x + rect.width / 2 : 1100,
      y: C.field.groundY - C.player.radius,
      vx: 0,
      vy: 0,
      onGround: true,
    })),
  };
  for (let i = 0; i < 30; i += 1) {
    playerState = advance(playerState, [{ ...IDLE, jump: true }, { ...IDLE }]);
  }
  const headTop = playerState.players[0].y - C.player.radius;
  assert(headTop > maxBarrierBottomY(), 'player head reached barrier zone');
});

test('circular barrier layouts appear in rotation and bounce the ball cleanly', () => {
  const layouts = getBarrierLayouts();
  const circular = layouts.filter((layout) =>
    layout.barriers.some((barrier) => barrier.shape === 'circle'),
  );
  assert(circular.length >= 2, 'expected circular barrier layouts in the rotation');
  const circle = getBarrierRects('barrier11')[0];
  assertEqual(circle.shape, 'circle', 'barrier11 should be circular');
  const R = C.ball.radius;

  // Fire the ball upward into the bottom of the circle: it must bounce down
  // without passing through the lower arc.
  let state = createMatch({ phase: 'playing', barrierLayout: 'barrier11' });
  state = {
    ...state,
    ball: {
      ...state.ball,
      x: circle.x,
      y: circle.y + circle.radius + R + 90,
      vx: 0,
      vy: -750,
    },
  };
  let minY = state.ball.y;
  let bouncedDown = false;
  for (let i = 0; i < 60; i += 1) {
    state = stepPhysics(state, IDLE_INPUTS);
    minY = Math.min(minY, state.ball.y);
    if (state.ball.vy > 0) bouncedDown = true;
  }
  assert(
    minY >= circle.y + circle.radius + R - 1,
    `ball tunnelled into circle to y=${minY}`,
  );
  assert(bouncedDown, 'ball did not bounce off the circular barrier');

  // Roll into the left side: the normal impulse must reverse vx and keep the
  // ball outside the circular boundary.
  let side = createMatch({ phase: 'playing', barrierLayout: 'barrier11' });
  side = {
    ...side,
    ball: {
      ...side.ball,
      x: circle.x - circle.radius - R - 70,
      y: circle.y,
      vx: 1000,
      vy: 0,
    },
  };
  let maxX = side.ball.x;
  let reversed = false;
  for (let i = 0; i < 50; i += 1) {
    side = stepPhysics(side, IDLE_INPUTS);
    maxX = Math.max(maxX, side.ball.x);
    if (side.ball.vx < 0) reversed = true;
    const dx = side.ball.x - circle.x;
    const dy = side.ball.y - circle.y;
    const minDist = circle.radius + R - 1.5;
    assert(
      dx * dx + dy * dy >= minDist * minDist || dx > 0,
      'ball ended up inside the circular barrier',
    );
  }
  assert(reversed, 'ball did not bounce back off the circular barrier side');
  assert(maxX <= circle.x - circle.radius - R + 2, `ball penetrated circular side to x=${maxX}`);
});

test('circular barriers obey the same symmetry and reach validation rules', () => {
  const ok = {
    id: 'circle-ok',
    barriers: [{ shape: 'circle', x: 640, y: 180, radius: 56 }],
  };
  assertEqual(validateBarrierLayout(ok, CONFIG, () => {}), [], 'centred circle should be valid');

  const asymmetric = {
    id: 'circle-asymmetric',
    barriers: [{ shape: 'circle', x: 500, y: 180, radius: 56 }],
  };
  const asymmetricIssues = validateBarrierLayout(asymmetric, CONFIG, () => {});
  assert(
    asymmetricIssues.some((issue) => issue.includes('symmetry')),
    'off-centre single circle must break symmetry',
  );

  const tooLow = {
    id: 'circle-low',
    barriers: [{ shape: 'circle', x: 640, y: 320, radius: 56 }],
  };
  const lowIssues = validateBarrierLayout(tooLow, CONFIG, () => {});
  assert(
    lowIssues.some((issue) => issue.includes('max reach-safe')),
    'circle dipping into head reach must be rejected',
  );
});

test('pickups never spawn inside barriers', () => {
  const layoutIds = getBarrierLayouts()
    .filter((layout) => layout.barriers.length > 0)
    .map((layout) => layout.id);
  for (const layoutId of layoutIds) {
    const rects = getBarrierRects(layoutId);
    for (let seed = 1; seed <= 25; seed += 1) {
      let state = createMatch({ phase: 'playing', seed, barrierLayout: layoutId });
      state = {
        ...state,
        augments: { ...state.augments, spawnTicks: 1 },
        ball: { ...state.ball, x: 30, y: 100, vx: 0, vy: 0 },
      };
      state = advance(state, IDLE_INPUTS);
      const pickup = state.augments.pickup;
      assert(pickup, 'pickup did not spawn');
      for (const rect of rects) {
        assert(
          !circleHitsBarrier(pickup.x, pickup.y, pickup.radius, rect),
          `pickup overlapped barrier in ${layoutId} seed ${seed}`,
        );
      }
    }
  }
});
