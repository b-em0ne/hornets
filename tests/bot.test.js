import { CONFIG } from '../src/config.js';
import { createBot } from '../src/bot.js';
import { advance, createMatch, TIMING } from '../src/game.js';
import { predictBallTrajectory, stepPhysics } from '../src/physics.js';
import { test, assert, assertClose, assertEqual } from './harness.js';

const C = CONFIG;
const G = C.field.groundY;
const PR = C.player.radius;
const IDLE = { left: false, right: false, jump: false, kick: false };

// A deliberately average "beginner" policy used only to check that Easy is
// beatable by someone who is not very good at the game.
const BEGINNER = {
  reactionTicks: 20,
  predictionSeconds: 0.02,
  mistakeChance: 0.06,
  idleChance: 0.1,
  mistakeRange: 60,
  deadzone: 14,
  standOff: 0.8,
  jumpChance: 0.45,
  blockChance: 0.25,
  kickChance: 0.7,
  kickRange: 1.0,
};

function make(difficulty, playerIndex, seed) {
  return difficulty === 'beginner'
    ? createBot({ difficulty: 'beginner', playerIndex, seed, preset: BEGINNER })
    : createBot({ difficulty, playerIndex, seed });
}

function playing({ p1x = 400, p2x = 880, ballX = 640, ballY = 200 } = {}) {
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
    ball: { ...state.ball, x: ballX, y: ballY, vx: 0, vy: 0 },
  };
}

// Play part of a match between two bot policies. Both sides are played, so a
// side bias in the arena cannot flatter either policy. Eight seeds x two sides
// keeps the result stable now that barrier layouts rotate after every goal.
function headToHead(a, b, ticks) {
  const result = { aWins: 0, bWins: 0, draws: 0, aGoals: 0, bGoals: 0 };
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    for (const swapped of [false, true]) {
      let state = createMatch({ phase: 'kickoff' });
      const first = make(swapped ? b : a, 0, seed * 2 + 1);
      const second = make(swapped ? a : b, 1, seed * 2 + 2);
      for (let tick = 0; tick < ticks && state.phase !== 'gameover'; tick += 1) {
        state = advance(state, [first.input(state), second.input(state)]);
      }
      const mine = swapped ? state.score[1] : state.score[0];
      const theirs = swapped ? state.score[0] : state.score[1];
      result.aGoals += mine;
      result.bGoals += theirs;
      if (mine > theirs) result.aWins += 1;
      else if (mine < theirs) result.bWins += 1;
      else result.draws += 1;
    }
  }
  return result;
}

// Full-length seeded matches, swapping sides so the arena's left/right bias
// cannot flatter either difficulty.
function fullMatchHeadToHead(a, b, seeds, ticks) {
  const result = { matches: 0, aWins: 0, bWins: 0, draws: 0, aGoals: 0, bGoals: 0 };
  for (const seed of seeds) {
    for (const swapped of [false, true]) {
      let state = createMatch({ phase: 'kickoff', seed: seed * 17 + (swapped ? 3 : 1) });
      const first = make(swapped ? b : a, 0, seed * 2 + 1);
      const second = make(swapped ? a : b, 1, seed * 2 + 2);
      for (let tick = 0; tick < ticks && state.phase !== 'gameover'; tick += 1) {
        state = advance(state, [first.input(state), second.input(state)]);
      }
      const mine = swapped ? state.score[1] : state.score[0];
      const theirs = swapped ? state.score[0] : state.score[1];
      result.matches += 1;
      result.aGoals += mine;
      result.bGoals += theirs;
      if (mine > theirs) result.aWins += 1;
      else if (mine < theirs) result.bWins += 1;
      else result.draws += 1;
    }
  }
  return result;
}

test('bot input is exactly the keyboard shape', () => {
  const bot = createBot({ difficulty: 'medium', playerIndex: 1, seed: 3 });
  const input = bot.input(playing());
  assertEqual(Object.keys(input).sort(), ['jump', 'kick', 'left', 'right']);
  for (const [key, value] of Object.entries(input)) {
    assert(typeof value === 'boolean', `${key} should be a boolean, got ${typeof value}`);
  }
});

test('the same seed makes the same decisions, a different seed does not', () => {
  let left = createMatch({ phase: 'kickoff' });
  let right = createMatch({ phase: 'kickoff' });
  const a = createBot({ difficulty: 'hard', playerIndex: 1, seed: 42 });
  const b = createBot({ difficulty: 'hard', playerIndex: 1, seed: 42 });

  for (let tick = 0; tick < 300; tick += 1) {
    const inputA = a.input(left);
    const inputB = b.input(right);
    assertEqual(inputA, inputB, `seeded bots diverged at tick ${tick}`);
    left = advance(left, [{ ...IDLE }, inputA]);
    right = advance(right, [{ ...IDLE }, inputB]);
  }
  assertEqual(left, right, 'identical seeds produced different matches');

  // Easy decides on a coin flip often enough that two seeds must diverge.
  let worldA = createMatch({ phase: 'kickoff' });
  let worldB = createMatch({ phase: 'kickoff' });
  const seedA = createBot({ difficulty: 'easy', playerIndex: 1, seed: 42 });
  const seedB = createBot({ difficulty: 'easy', playerIndex: 1, seed: 43 });
  let differs = false;
  for (let tick = 0; tick < 300 && !differs; tick += 1) {
    const inputA = seedA.input(worldA);
    const inputB = seedB.input(worldB);
    differs =
      inputA.left !== inputB.left ||
      inputA.right !== inputB.right ||
      inputA.jump !== inputB.jump ||
      inputA.kick !== inputB.kick;
    worldA = advance(worldA, [{ ...IDLE }, inputA]);
    worldB = advance(worldB, [{ ...IDLE }, inputB]);
  }
  assert(differs, 'two different seeds produced identical input for 300 ticks');
});

test('bot never mutates the state it reads', () => {
  let state = createMatch({ phase: 'kickoff' });
  const bot = createBot({ difficulty: 'hard', playerIndex: 1, seed: 9 });
  for (let tick = 0; tick < 200; tick += 1) {
    const before = JSON.stringify(state);
    const input = bot.input(state);
    assertEqual(JSON.parse(before), JSON.parse(JSON.stringify(state)), `state changed at tick ${tick}`);
    state = advance(state, [{ ...IDLE }, input]);
  }
});

test('bot never reaches for Math.random', () => {
  const real = Math.random;
  Math.random = () => {
    throw new Error('the bot must stay deterministic');
  };
  try {
    let state = createMatch({ phase: 'kickoff' });
    const bot = createBot({ difficulty: 'hard', playerIndex: 1, seed: 5 });
    for (let tick = 0; tick < 120; tick += 1) {
      state = advance(state, [{ ...IDLE }, bot.input(state)]);
    }
  } finally {
    Math.random = real;
  }
});

test('extra fields on an input cannot boost a player', () => {
  const state = playing({ p1x: 500, p2x: 900, ballX: 560, ballY: G - 80 });
  const clean = { left: true, right: false, jump: true, kick: true };
  const cheat = { ...clean, power: 1e9, speed: 1e9, reach: 1e9 };
  const honest = stepPhysics(state, [clean, { ...IDLE }]);
  const boosted = stepPhysics(state, [cheat, { ...IDLE }]);
  assertEqual(boosted, honest, 'unknown input fields changed the simulation');
});

test('bot-driven players stay inside human movement limits', () => {
  let state = createMatch({ phase: 'kickoff' });
  const bot = createBot({ difficulty: 'hard', playerIndex: 1, seed: 11 });
  let maxSpeed = 0;
  let highestJump = G;
  for (let tick = 0; tick < 400; tick += 1) {
    state = advance(state, [{ ...IDLE }, bot.input(state)]);
    for (const player of state.players) {
      maxSpeed = Math.max(maxSpeed, Math.abs(player.vx));
      highestJump = Math.min(highestJump, player.y);
    }
  }
  assert(maxSpeed <= C.player.moveSpeed + 0.5, `bot moved at ${maxSpeed} px/s`);
  // A jump can only lift a player by jumpSpeed^2 / (2 * gravity) from standing.
  const apex = G - PR - (C.player.jumpSpeed ** 2) / (2 * C.player.gravity);
  assert(highestJump >= apex - 1, `bot jumped to ${highestJump}, above the human apex ${apex}`);
});

test('reaction delay really stops the bot seeing the new ball position', () => {
  const preset = {
    reactionTicks: 40,
    predictionSeconds: 0,
    mistakeChance: 0,
    idleChance: 0,
    mistakeRange: 0,
    deadzone: 1,
    standOff: 0.9,
    jumpChance: 0,
    blockChance: 0,
    kickChance: 0,
    kickRange: 1,
    replanTicks: 1,
  };
  const leftBall = playing({ p1x: 640, p2x: 1100, ballX: 200, ballY: G - C.ball.radius });
  const rightBall = playing({ p1x: 640, p2x: 1100, ballX: 1100, ballY: G - C.ball.radius });

  const slow = createBot({ difficulty: 'slow', playerIndex: 0, seed: 1, preset });
  const quick = createBot({ difficulty: 'quick', playerIndex: 0, seed: 1, preset: { ...preset, reactionTicks: 0 } });

  for (let tick = 0; tick < 45; tick += 1) {
    assert(slow.input(leftBall).left, 'the bot should walk towards a ball on its left');
    assert(quick.input(leftBall).left, 'the quick bot should also walk left');
  }

  // The ball teleports across the arena. The quick bot sees it now; the slow
  // bot is still looking at the old snapshots and must keep walking left.
  for (let tick = 0; tick < 30; tick += 1) {
    const seen = slow.input(rightBall);
    assert(seen.left && !seen.right, `stale snapshot should still point left at tick ${tick}`);
  }
  const now = quick.input(rightBall);
  assert(now.right && !now.left, 'a bot with no delay should react immediately');

  for (let tick = 0; tick < 20; tick += 1) slow.input(rightBall);
  const caughtUp = slow.input(rightBall);
  assert(caughtUp.right && !caughtUp.left, 'the delayed bot should catch up after its reaction time');
});

test('difficulty ladder: hard beats medium beats easy, and easy is beatable', () => {
  const ticks = 1600;
  const hardEasy = headToHead('hard', 'easy', ticks);
  assert(hardEasy.aWins >= 5, `hard should beat easy, got ${hardEasy.aWins} wins`);
  assert(hardEasy.aGoals > hardEasy.bGoals, `hard should outscore easy, got ${hardEasy.aGoals}:${hardEasy.bGoals}`);

  const hardMedium = headToHead('hard', 'medium', ticks);
  assert(hardMedium.aWins >= 5, `hard should beat medium, got ${hardMedium.aWins} wins`);
  assert(hardMedium.aGoals > hardMedium.bGoals, `hard should outscore medium, got ${hardMedium.aGoals}:${hardMedium.bGoals}`);

  const mediumEasy = headToHead('medium', 'easy', ticks);
  assert(mediumEasy.aWins > mediumEasy.bWins, `medium should beat easy, got ${mediumEasy.aWins}:${mediumEasy.bWins}`);
  assert(mediumEasy.aGoals > mediumEasy.bGoals, `medium should outscore easy, got ${mediumEasy.aGoals}:${mediumEasy.bGoals}`);

  const beginnerEasy = headToHead('beginner', 'easy', ticks);
  assert(beginnerEasy.aWins >= 4, `easy must be beatable by a beginner, got ${beginnerEasy.aWins} wins`);
  assert(beginnerEasy.aGoals > beginnerEasy.bGoals, `a beginner should outscore easy, got ${beginnerEasy.aGoals}:${beginnerEasy.bGoals}`);

  const beginnerHard = headToHead('beginner', 'hard', ticks);
  assert(beginnerHard.bWins >= 5, `hard should clearly beat a beginner, got ${beginnerHard.bWins} wins`);
});

test('expert trajectory prediction includes barrier, wall and floor bounces', () => {
  const state = createMatch({ phase: 'playing', seed: 1, barrierLayout: 'barrier1' });
  const players = state.players.map((player, index) => ({
    ...player,
    x: index === 0 ? 60 : 1220,
    y: G - PR,
    vx: 0,
    vy: 0,
    onGround: true,
  }));
  const start = {
    ...state,
    players,
    ball: { ...state.ball, x: 640, y: 320, vx: 0, vy: -700 },
  };
  const path = predictBallTrajectory(start.ball, start.barrierLayout, 90);
  let live = start;
  let barrierBounce = false;
  for (let index = 1; index < path.length; index += 1) {
    live = stepPhysics(live, [{ ...IDLE }, { ...IDLE }]);
    assertClose(live.ball.x, path[index].x, 1e-6, `predicted x drifted at tick ${index}`);
    assertClose(live.ball.y, path[index].y, 1e-6, `predicted y drifted at tick ${index}`);
    if (path[index].vy > 0 && path[index - 1].vy < 0 && path[index].y < 300) {
      barrierBounce = true;
    }
  }
  assert(barrierBounce, 'prediction missed the barrier bounce');

  const wall = predictBallTrajectory(
    { ...start.ball, x: 1180, y: 300, vx: 900, vy: 0 },
    'none',
    60,
  );
  assert(
    wall.some((point, index) => index > 0 && point.vx < 0 && wall[index - 1].vx > 0),
    'prediction missed the side-wall bounce',
  );

  const floor = predictBallTrajectory(
    { ...start.ball, x: 300, y: 300, vx: 0, vy: 600 },
    'none',
    60,
  );
  assert(
    floor.some((point, index) => index > 0 && point.vy < 0 && floor[index - 1].vy > 0),
    'prediction missed the floor bounce',
  );
});

test('expert clearly beats hard in 20 seeded full matches', () => {
  // Ten seeds x both sides = 20 matches. Full matches include kickoff/goal
  // pauses and golden goal, so allow up to three clock lengths of simulation.
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const result = fullMatchHeadToHead(
    'expert',
    'hard',
    seeds,
    TIMING.durationTicks * 3,
  );
  const total = result.matches;
  const winRate = result.aWins / total;
  const lossRate = result.bWins / total;
  const drawRate = result.draws / total;
  const avgExpert = result.aGoals / total;
  const avgHard = result.bGoals / total;
  console.log(
    `[expert vs hard] ${total} matches: expert wins ${result.aWins} (${(winRate * 100).toFixed(1)}%), ` +
      `hard wins ${result.bWins} (${(lossRate * 100).toFixed(1)}%), ` +
      `draws ${result.draws} (${(drawRate * 100).toFixed(1)}%); ` +
      `average score expert ${avgExpert.toFixed(2)} - ${avgHard.toFixed(2)} hard`,
  );
  assertEqual(total, 20);
  assert(winRate > 0.5, `expert should win clearly more than half, got ${winRate.toFixed(2)}`);
  assert(winRate >= 0.6, `expert should be clearly stronger than hard, got ${winRate.toFixed(2)}`);
  assert(result.aGoals > result.bGoals, 'expert should outscore hard');
  assert(result.bWins >= 1, 'expert should not be unbeatable');
});

test('expert never sends kick input while injured', () => {
  let state = createMatch({ phase: 'playing', seed: 5 });
  state = {
    ...state,
    players: state.players.map((player, index) =>
      index === 1 ? { ...player, x: 900, y: G - PR, facing: -1 } : player,
    ),
    ball: { ...state.ball, x: 848, y: G - PR + 30, vx: 0, vy: 0 },
    augments: {
      ...state.augments,
      effects: [{ augmentId: 'injury', target: 1, ticksLeft: 600 }],
    },
  };
  const bot = createBot({ difficulty: 'expert', playerIndex: 1, seed: 3 });
  let kicked = false;
  for (let tick = 0; tick < 90; tick += 1) {
    const input = bot.input(state);
    if (input.kick) kicked = true;
    state = advance(state, [{ ...IDLE }, input]);
    // Keep the ball in the boot's path so the only thing stopping a kick is
    // the injury rule.
    state = {
      ...state,
      ball: {
        ...state.ball,
        x: state.players[1].x - 52,
        y: state.players[1].y + 30,
        vx: 0,
        vy: 0,
      },
    };
  }
  assert(!kicked, 'injured expert tried to kick');
  assertEqual(state.players[1].kickTicks, 0, 'injured expert started a kick');
});

test('expert does not jitter while retreating or kick away from goal', () => {
  // Facing away from the attack direction while steers right: the bot used to
  // force a left turn every other tick, alternating left/right forever.
  let state = createMatch({ phase: 'playing', seed: 5 });
  state = {
    ...state,
    players: state.players.map((player, index) => ({
      ...player,
      x: index === 0 ? 200 : 800,
      y: G - PR,
      vx: 0,
      vy: 0,
      onGround: true,
      facing: 1,
    })),
    ball: { ...state.ball, x: 1100, y: G - C.ball.radius, vx: 0, vy: 0 },
  };
  const bot = createBot({ difficulty: 'expert', playerIndex: 1, seed: 3 });
  let leftTurns = 0;
  let rightTurns = 0;
  for (let tick = 0; tick < 25; tick += 1) {
    const input = bot.input(state);
    if (input.left) leftTurns += 1;
    if (input.right) rightTurns += 1;
    state = advance(state, [{ ...IDLE }, input]);
  }
  assertEqual(leftTurns, 0, 'expert oscillated backwards while retreating');
  assert(rightTurns >= 15, `expert should keep moving toward the ball, got ${rightTurns} right turns`);

  // Kick applies facing from movement before starting the swing, so the press
  // tick must never step away from the goal and flip the shot backwards.
  let match = createMatch({ phase: 'kickoff', seed: 3 * 17 + 3 });
  const expert = createBot({ difficulty: 'expert', playerIndex: 1, seed: 8 });
  const hard = createBot({ difficulty: 'hard', playerIndex: 0, seed: 7 });
  let prevKick = false;
  let kicks = 0;
  for (let tick = 0; tick < 1200 && match.phase !== 'gameover'; tick += 1) {
    const input = expert.input(match);
    const pressing = input.kick && !prevKick;
    prevKick = input.kick;
    const cooldown = match.players[1].kickCooldown;
    const next = advance(match, [hard.input(match), input]);
    if (pressing && cooldown <= 0) {
      kicks += 1;
      assertEqual(next.players[1].facing, -1, `expert kicked away from goal at tick ${tick}`);
    }
    match = next;
  }
  assert(kicks > 0, 'expected at least one expert kick in the sample match');
});

test('mode and difficulty survive kickoff and goals', () => {
  const local = createMatch();
  assertEqual([local.mode, local.botDifficulty], ['local', null]);

  let state = createMatch({ phase: 'kickoff', mode: 'bot', botDifficulty: 'hard' });
  assertEqual([state.mode, state.botDifficulty], ['bot', 'hard']);
  for (let tick = 0; tick < 200; tick += 1) state = advance(state, [{ ...IDLE }, { ...IDLE }]);
  assertEqual([state.mode, state.botDifficulty], ['bot', 'hard'], 'mode was lost during play');

  // A goal goes through the goal pause and the kickoff reset.
  state = {
    ...createMatch({ phase: 'playing', mode: 'bot', botDifficulty: 'easy' }),
    ball: {
      ...createMatch({ phase: 'playing' }).ball,
      x: CONFIG.world.width + 4,
      y: G - CONFIG.ball.radius,
      vx: 400,
      vy: 0,
    },
  };
  state = advance(state, [{ ...IDLE }, { ...IDLE }]);
  assert(state.events.some((event) => event.type === 'goal'), 'the placed ball should score');
  for (let tick = 0; tick < 300; tick += 1) state = advance(state, [{ ...IDLE }, { ...IDLE }]);
  assertEqual([state.mode, state.botDifficulty], ['bot', 'easy'], 'mode was lost after a goal');
});
