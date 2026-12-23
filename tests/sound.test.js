import { soundCues } from '../src/audio.js';
import { CONFIG } from '../src/config.js';
import { createMatch } from '../src/game.js';
import { stepPhysics } from '../src/physics.js';
import { test, assert, assertEqual } from './harness.js';

const C = CONFIG;
const G = C.field.groundY;
const PR = C.player.radius;
const R = C.ball.radius;
const IDLE = { left: false, right: false, jump: false, kick: false, fireShot: false };
const IDLE_INPUTS = [{ ...IDLE }, { ...IDLE }];

test('foot contact increments the kick sound counter once per swing', () => {
  const base = createMatch({ phase: 'playing' });
  let state = {
    ...base,
    players: base.players.map((player, index) => ({
      ...player,
      x: index === 0 ? 500 : 1100,
      y: G - PR,
      vx: 0,
      vy: 0,
      onGround: true,
      facing: index === 0 ? 1 : -1,
      foot: { x: 0, y: 0, swing: 0, active: false },
    })),
    ball: { ...base.ball, x: 575, y: G - PR - 8, vx: 0, vy: 0 },
  };
  assertEqual(state.sfx, { touch: 0, kick: 0 }, 'counter starts at zero');
  const held = { ...IDLE, kick: true };
  for (let i = 0; i < C.player.kick.swingTicks; i += 1) {
    state = stepPhysics(state, [held, IDLE]);
  }
  assert(state.ball.vx > 100, 'ball should be kicked');
  assertEqual(state.sfx, { touch: 0, kick: 1 }, 'one clean kick cue, no touch cue');
  for (let i = 0; i < 8; i += 1) {
    state = stepPhysics(state, [held, IDLE]);
  }
  assertEqual(state.sfx.kick, 1, 'holding the kick must not retrigger the cue');
});

test('header impact increments touch but a ball resting on a head does not', () => {
  const base = createMatch({ phase: 'playing' });
  const head = base.players[0];
  let state = {
    ...base,
    ball: {
      ...base.ball,
      x: head.x,
      y: head.y - (PR + R) - 42,
      vx: 0,
      vy: 650,
    },
  };
  for (let i = 0; i < 24; i += 1) state = stepPhysics(state, IDLE_INPUTS);
  assert(state.sfx.touch >= 1, 'falling header should produce a touch cue');
  const afterHeader = state.sfx.touch;

  const resting = createMatch({ phase: 'playing' });
  const stayHead = resting.players[0];
  state = {
    ...resting,
    ball: {
      ...resting.ball,
      x: stayHead.x,
      y: stayHead.y - (PR + R) - 0.1,
      vx: 0,
      vy: 0,
    },
  };
  for (let i = 0; i < 90; i += 1) state = stepPhysics(state, IDLE_INPUTS);
  assertEqual(state.sfx.touch, 0, 'resting gravity contact must stay silent');
  assert(afterHeader >= 1);
});

test('soundCues maps counters and score increases to cue names', () => {
  const zero = { sfx: { touch: 0, kick: 0 }, score: [0, 0] };
  assertEqual(soundCues(zero, { ...zero }), [], 'no changes, no cues');
  assertEqual(
    soundCues(zero, { sfx: { touch: 1, kick: 0 }, score: [0, 0] }),
    ['touch'],
    'touch cue',
  );
  assertEqual(
    soundCues(zero, { sfx: { touch: 0, kick: 1 }, score: [0, 0] }),
    ['kick'],
    'kick cue',
  );
  assertEqual(
    soundCues(zero, { sfx: { touch: 0, kick: 0 }, score: [0, 1] }),
    ['goal'],
    'goal cue',
  );
  assertEqual(
    soundCues(
      { sfx: { touch: 1, kick: 1 }, score: [0, 0] },
      { sfx: { touch: 2, kick: 2 }, score: [1, 0] },
    ),
    ['touch', 'kick', 'goal'],
    'combined cues',
  );
  assertEqual(soundCues(null, zero), [], 'missing previous state is safe');
});
