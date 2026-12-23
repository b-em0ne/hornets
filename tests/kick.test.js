import { CONFIG } from '../src/config.js';
import { advance, createMatch, TIMING } from '../src/game.js';
import { footPose, stepPhysics } from '../src/physics.js';
import { test, assert, assertClose, assertEqual } from './harness.js';

const C = CONFIG;
const G = C.field.groundY;
const PR = C.player.radius;
const R = C.ball.radius;
const IDLE = { left: false, right: false, jump: false, kick: false };
const IDLE_INPUTS = [{ ...IDLE }, { ...IDLE }];

function playing(ballX = 640, ballY = 200) {
  const state = createMatch({ phase: 'playing' });
  return {
    ...state,
    players: state.players.map((player, index) => ({
      ...player,
      x: index === 0 ? 500 : 1100,
      y: G - PR,
      vx: 0,
      vy: 0,
      onGround: true,
      facing: index === 0 ? 1 : -1,
      foot: { x: 0, y: 0, swing: 0, active: false },
    })),
    ball: { ...state.ball, x: ballX, y: ballY, vx: 0, vy: 0 },
  };
}

function step(state, p1, ticks) {
  let next = state;
  for (let i = 0; i < ticks; i += 1) {
    next = stepPhysics(next, [p1, IDLE]);
  }
  return next;
}

test('foot forward offset is shared by physical and drawn rest pose', () => {
  assert(C.player.footForwardOffset > 0, 'footForwardOffset missing');
  assertEqual(C.player.footRestX, C.player.footForwardOffset);
  assertEqual(C.player.shoeOffsetX, C.player.footForwardOffset);
  const right = footPose(100, 200, 1, 0);
  const left = footPose(100, 200, -1, 0);
  assertClose(right.x - 100, C.player.footForwardOffset, 1e-9, 'right rest x');
  assertClose(left.x - 100, -C.player.footForwardOffset, 1e-9, 'left rest x');
  assertClose(right.y - 200, C.player.footRestY, 1e-9, 'rest height unchanged');
});

test('holding kick swings shoe to final pose and keeps it there', () => {
  let state = playing();
  const held = { ...IDLE, kick: true };
  state = step(state, held, 2);
  assert(state.players[0].foot.swing > 0 && state.players[0].foot.swing < 1, 'shoe should be swinging');
  assert(state.players[0].kickHeld, 'kickHeld should be true while pressed');
  state = step(state, held, CONFIG.player.kick.swingTicks + 4);
  const p = state.players[0];
  assertClose(p.foot.swing, 1, 1e-9, 'held shoe did not reach final pose');
  assertClose(p.x + C.player.shoeKickX, 546, 1e-6, 'final pose x changed');
  assertClose(p.y + C.player.shoeKickY, G - PR + C.player.shoeKickY, 1e-6, 'final pose y changed');
  assertEqual(p.foot.active, false, 'held final shoe must not keep an active hitbox');
  const snap = JSON.parse(JSON.stringify(state));
  assertEqual(snap.players[0].kickHeld, true, 'kick held state must be serialisable for snapshots');
  assertClose(snap.players[0].foot.swing, 1, 1e-9, 'shoe pose missing from snapshots');
});

test('releasing kick returns the shoe smoothly to rest in kickReturnTime', () => {
  let state = playing();
  state = step(state, { ...IDLE, kick: true }, CONFIG.player.kick.swingTicks + 2);
  assertClose(state.players[0].foot.swing, 1, 1e-9);
  let released = state.players[0].foot.swing;
  state = step(state, IDLE, 1);
  const afterOne = state.players[0].foot.swing;
  assert(afterOne < released && afterOne > 0, 'first release tick should move partway to rest');
  const returnTicks = Math.ceil(C.player.kick.kickReturnTime * C.loop.ticksPerSecond) + 1;
  state = step(state, IDLE, returnTicks);
  assertClose(state.players[0].foot.swing, 0, 1e-9, 'shoe did not return to rest');
  assertEqual(state.players[0].kickHeld, false);
});

test('holding does not hit twice; release + cooldown allows a new swing', () => {
  const ballX = 575;
  const ballY = G - PR - 8;
  let state = playing(ballX, ballY);
  const held = { ...IDLE, kick: true };
  state = step(state, held, CONFIG.player.kick.swingTicks);
  assert(state.ball.vx > 100, 'first kick should launch the ball');
  const firstVx = state.ball.vx;
  // Put a fresh ball in the hitbox while the button is still held.
  state = {
    ...state,
    ball: { ...state.ball, x: ballX, y: ballY, vx: 0, vy: 0 },
  };
  state = step(state, held, 8);
  assertEqual(state.ball.vx, 0, 'held shoe kicked again');
  assertEqual(state.players[0].kickConnected, true, 'kickConnected must stay set for one swing');

  // Release, wait out cooldown, place a ball in front and press again.
  state = step(state, IDLE, C.player.kick.durationTicks + C.player.kick.cooldownTicks + 2);
  assert(state.players[0].kickCooldown <= 0, 'kick cooldown did not finish');
  state = {
    ...state,
    ball: { ...state.ball, x: ballX, y: ballY, vx: 0, vy: 0 },
  };
  state = step(state, held, CONFIG.player.kick.swingTicks);
  assert(state.ball.vx > 100, 'second press after release did not kick');
  assert(state.players[0].kickConnected, 'new swing should set kickConnected');
  assert(firstVx !== state.ball.vx || state.ball.vx > 100);
});

test('injured player holding kick keeps shoe down', () => {
  let state = playing();
  state = {
    ...state,
    augments: {
      ...state.augments,
      effects: [{ augmentId: 'injury', target: 0, ticksLeft: 600 }],
    },
  };
  state = advance(state, [{ ...IDLE, kick: true }, { ...IDLE }]);
  for (let i = 0; i < 8; i += 1) state = advance(state, [{ ...IDLE, kick: true }, { ...IDLE }]);
  assertEqual(state.players[0].foot.swing, 0, 'injured shoe moved');
  assertEqual(state.players[0].kickHeld, false);
  assertEqual(state.players[0].kickTicks, 0);
});

test('fire-shot launches much harder than the old super kick and respects its 10 second cooldown', () => {
  const ballX = 575;
  const ballY = G - PR - 8;
  const fireCfg = C.player.fireShot;
  assertEqual(fireCfg.cooldownSeconds, 10, 'fire-shot cooldown');
  assert(fireCfg.powerMultiplier > 1.5, 'fire-shot should beat the old 1.5x super kick power');
  assert(fireCfg.maxSpeed > C.ball.maxSpeed, 'fire-shot should raise the ball speed cap');

  let normal = step(playing(ballX, ballY), { ...IDLE, kick: true }, C.player.kick.swingTicks);
  const normalSpeed = Math.hypot(normal.ball.vx, normal.ball.vy);
  assert(normalSpeed > 100, 'normal kick should launch the ball');

  let state = step(
    playing(ballX, ballY),
    { ...IDLE, fireShot: true },
    C.player.kick.swingTicks,
  );
  const fireSpeed = Math.hypot(state.ball.vx, state.ball.vy);
  assert(fireSpeed > normalSpeed * 2.2, 'fire-shot should launch the ball much harder');
  assert(fireSpeed > C.ball.maxSpeed, 'fire-shot should exceed the old super kick speed cap');
  assert(fireSpeed <= fireCfg.maxSpeed + 1e-6, 'fire-shot should respect its own speed cap');
  assert(state.players[0].fireShotTicks > 0, 'fire-shot aura timer should start');
  assert(state.ball.fireTicks > 0, 'fire-shot ball should be burning');
  const cooldownTicks = Math.round(fireCfg.cooldownSeconds * C.loop.ticksPerSecond);
  assert(
    state.players[0].fireShotCooldown > 0 &&
      state.players[0].fireShotCooldown <= cooldownTicks,
    'fire-shot cooldown should start at 10 seconds',
  );

  // Wait out only the normal kick cooldown, then try fire-shot again while its
  // 10 second cooldown is still running.
  const shortWait = C.player.kick.durationTicks + C.player.kick.cooldownTicks + 2;
  state = step(state, IDLE, shortWait);
  assert(state.players[0].kickCooldown <= 0, 'normal swing cooldown should be ready');
  assert(state.players[0].fireShotCooldown > 0, 'fire-shot cooldown should still run');
  state = {
    ...state,
    ball: { ...state.ball, x: ballX, y: ballY, vx: 0, vy: 0, fireTicks: 0 },
  };
  state = step(state, { ...IDLE, fireShot: true }, C.player.kick.swingTicks);
  assertEqual(state.ball.vx, 0, 'fire-shot was reused during cooldown');
  assertEqual(state.players[0].fireShotTicks, 0, 'fire aura should not start on cooldown');

  state = step(state, IDLE, state.players[0].fireShotCooldown + 2);
  assert(state.players[0].fireShotCooldown <= 0, 'fire-shot cooldown did not finish');
  state = {
    ...state,
    ball: { ...state.ball, x: ballX, y: ballY, vx: 0, vy: 0, fireTicks: 0 },
  };
  state = step(state, { ...IDLE, fireShot: true }, C.player.kick.swingTicks);
  assert(state.ball.vx > 100, 'fire-shot should work again after cooldown');
});

test('fire-shot is blocked while injured and keeps cooling down through kickoff', () => {
  let state = step(
    playing(575, G - PR - 8),
    { ...IDLE, fireShot: true },
    2,
  );
  const cooldown = state.players[0].fireShotCooldown;
  assert(cooldown > 0, 'fire-shot should start its cooldown');
  state = { ...state, ball: { ...state.ball, x: -(CONFIG.field.goalLineInset + 1), y: G - 80, vx: 0, vy: 0 } };
  state = advance(state, IDLE_INPUTS);
  assertEqual(state.phase, 'goal', 'goal phase');
  for (let i = 0; i < TIMING.goalPauseTicks + 1; i += 1) state = advance(state, IDLE_INPUTS);
  assertEqual(state.phase, 'kickoff', 'kickoff after goal');
  assert(
    state.players[0].fireShotCooldown > 0 &&
      state.players[0].fireShotCooldown <= cooldown,
    'fire-shot cooldown should survive kickoff',
  );

  state = {
    ...playing(575, G - PR - 8),
    augments: {
      ...playing().augments,
      effects: [{ augmentId: 'injury', target: 0, ticksLeft: 600 }],
    },
  };
  state = advance(state, [{ ...IDLE, fireShot: true }, { ...IDLE }]);
  assertEqual(state.players[0].fireShotCooldown, 0, 'injured player used fire-shot');
  assertEqual(state.players[0].foot.swing, 0, 'injured fire-shot moved the shoe');
});

test('burning fire-shot ball keeps the higher speed cap until the fire burns out', () => {
  const fireLimit = C.player.fireShot.maxSpeed;
  assert(fireLimit > C.ball.maxSpeed, 'fire-shot cap must beat the normal cap');
  let state = playing();
  state = {
    ...state,
    ball: { ...state.ball, x: 400, y: 300, vx: fireLimit + 1000, vy: 0, fireTicks: 10 },
  };
  const burning = stepPhysics(state, IDLE_INPUTS);
  const burningSpeed = Math.hypot(burning.ball.vx, burning.ball.vy);
  assert(burningSpeed > C.ball.maxSpeed, 'burning ball should exceed the normal speed cap');
  assert(burningSpeed <= fireLimit + 1e-6, 'burning ball should obey the fire-shot cap');
  assertEqual(burning.ball.fireTicks, 9, 'fire timer should tick down');

  const normal = stepPhysics(
    { ...state, ball: { ...state.ball, vx: fireLimit + 1000, fireTicks: 0 } },
    IDLE_INPUTS,
  );
  const normalSpeed = Math.hypot(normal.ball.vx, normal.ball.vy);
  assert(normalSpeed <= C.ball.maxSpeed + 1e-6, 'non-burning ball should obey the normal cap');
});
