import { CONFIG } from '../src/config.js';
import { advance, createMatch } from '../src/game.js';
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
