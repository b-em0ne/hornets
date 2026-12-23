import { CONFIG } from '../src/config.js';
import { normalizeMatchSeconds } from '../src/config.js';
import { advance, createMatch, pauseMatch, resumeMatch, TIMING } from '../src/game.js';
import { test, assert, assertEqual } from './harness.js';

const IDLE = { left: false, right: false, jump: false, kick: false };
const IDLE_INPUTS = [{ ...IDLE }, { ...IDLE }];
const W = CONFIG.world.width;
const G = CONFIG.field.groundY;
const GOAL_INSET = CONFIG.field.goalLineInset;
const IN_LEFT_GOAL = -(GOAL_INSET + 1);
const IN_RIGHT_GOAL = W + GOAL_INSET + 1;

function step(state, ticks) {
  let next = state;
  for (let i = 0; i < ticks; i += 1) next = advance(next, IDLE_INPUTS);
  return next;
}

function kickoffStarted() {
  return step(createMatch({ phase: 'kickoff' }), TIMING.kickoffTicks);
}

function inPlay(overrides = {}) {
  return { ...createMatch({ phase: 'playing' }), ...overrides };
}

function ballAt(state, x, y) {
  return { ...state, ball: { ...state.ball, x, y, vx: 0, vy: 0 } };
}

test('configuration produces a 90 second match', () => {
  assertEqual(TIMING.durationTicks, 90 * CONFIG.loop.ticksPerSecond, 'clock length');
  const state = createMatch();
  assertEqual(state.phase, 'menu', 'a new match starts in the menu');
  assertEqual(state.score, [0, 0], 'score starts level');
  assertEqual(state.clockTicks, TIMING.durationTicks, 'clock starts full');
});

test('match duration options select 40, 60 or 90 seconds', () => {
  assertEqual(CONFIG.match.durationOptions, [40, 60, 90], 'duration options');
  for (const seconds of CONFIG.match.durationOptions) {
    assertEqual(normalizeMatchSeconds(seconds), seconds);
    assertEqual(normalizeMatchSeconds(String(seconds)), seconds);
    const state = createMatch({
      phase: 'kickoff',
      durationTicks: seconds * CONFIG.loop.ticksPerSecond,
    });
    assertEqual(state.clockTicks, seconds * CONFIG.loop.ticksPerSecond, `${seconds}s clock`);
  }
  assertEqual(normalizeMatchSeconds(30), CONFIG.match.durationSeconds, 'invalid fallback');
  assertEqual(normalizeMatchSeconds('nope'), CONFIG.match.durationSeconds, 'NaN fallback');
});

test('kickoff countdown hands over to play', () => {
  let state = createMatch({ phase: 'kickoff' });
  state = step(state, TIMING.kickoffTicks - 1);
  assertEqual(state.phase, 'kickoff', 'still counting down');
  state = advance(state, IDLE_INPUTS);
  assertEqual(state.phase, 'playing', 'play should start after the countdown');
});

test('clock only runs during play', () => {
  let state = kickoffStarted();
  const atStart = state.clockTicks;
  state = step(state, 60);
  assertEqual(state.clockTicks, atStart - 60, 'one second of play');
});

test('a goal scores for the other player and pauses play', () => {
  let state = inPlay();
  state = ballAt(state, IN_LEFT_GOAL, 600);
  const clock = state.clockTicks;
  state = advance(state, IDLE_INPUTS);
  assertEqual(state.phase, 'goal', 'goal phase');
  assertEqual(state.score, [0, 1], 'right player scores in the left goal');
  assertEqual(state.lastScorer, 1, 'scorer recorded');
  assertEqual(state.clockTicks, clock, 'clock pauses during the goal');
});

test('goal line sits slightly inside each net', () => {
  assert(GOAL_INSET > 0 && GOAL_INSET <= 12, 'goal line inset should stay small');
  for (const x of [-GOAL_INSET + 0.5, W + GOAL_INSET - 0.5]) {
    let state = ballAt(inPlay(), x, 600);
    state = advance(state, IDLE_INPUTS);
    assertEqual(state.phase, 'playing', `ball at ${x} must not score yet`);
    assertEqual(state.score, [0, 0], 'no score before crossing the inset line');
  }
  let leftState = ballAt(inPlay(), IN_LEFT_GOAL, 600);
  leftState = advance(leftState, IDLE_INPUTS);
  assertEqual(leftState.score, [0, 1], 'crossing by more than the inset scores left');
  let rightState = ballAt(inPlay(), IN_RIGHT_GOAL, 600);
  rightState = advance(rightState, IDLE_INPUTS);
  assertEqual(rightState.score, [1, 0], 'crossing by more than the inset scores right');
});

test('kickoff resets bodies but keeps the score and clock', () => {
  let state = inPlay();
  state = ballAt(state, IN_RIGHT_GOAL, 600);
  state = advance(state, IDLE_INPUTS);
  assertEqual(state.score, [1, 0], 'left player scores in the right goal');

  const clock = state.clockTicks;
  state = step(state, TIMING.goalPauseTicks);
  assertEqual(state.phase, 'kickoff', 'kickoff after the goal pause');
  assertEqual(state.score, [1, 0], 'score preserved');
  assertEqual(state.clockTicks, clock, 'clock preserved');
  assertEqual(state.ball.x, W / 2, 'ball back at the centre');
  assertEqual(state.players[0].x, W / 2 - CONFIG.player.kickoffInset, 'left player reset');
  assertEqual(state.players[1].x, W / 2 + CONFIG.player.kickoffInset, 'right player reset');
});

test('full time with a lead ends the match', () => {
  let state = inPlay({ clockTicks: 1, score: [2, 1] });
  state = advance(state, IDLE_INPUTS);
  assertEqual(state.phase, 'gameover', 'match should end');
  assertEqual(state.winner, 0, 'player 1 wins');
  assertEqual(state.clockTicks, 0, 'clock at zero');
});

test('full time on a draw starts golden goal', () => {
  let state = inPlay({ clockTicks: 1, score: [1, 1] });
  state = advance(state, IDLE_INPUTS);
  assertEqual(state.phase, 'playing', 'still playing');
  assertEqual(state.goldenGoal, true, 'golden goal armed');
  assertEqual(state.clockTicks, 0, 'clock stopped at zero');
});

test('a golden goal ends the match immediately', () => {
  let state = inPlay({ clockTicks: 0, goldenGoal: true, score: [1, 1] });
  state = ballAt(state, IN_LEFT_GOAL, 600);
  state = advance(state, IDLE_INPUTS);
  assertEqual(state.phase, 'goal', 'goal registered');
  assertEqual(state.score, [1, 2], 'score updated');

  state = step(state, TIMING.goalPauseTicks);
  assertEqual(state.phase, 'gameover', 'golden goal ends the match');
  assertEqual(state.winner, 1, 'player 2 wins');
});

test('pause freezes the clock and resume restores play', () => {
  let state = kickoffStarted();
  const paused = pauseMatch(state);
  assertEqual(paused.phase, 'paused', 'pause phase');
  const clock = paused.clockTicks;
  state = step(paused, 240);
  assertEqual(state.clockTicks, clock, 'clock frozen while paused');
  const resumed = resumeMatch(state);
  assertEqual(resumed.phase, 'playing', 'resume returns to play');
  assertEqual(resumeMatch(resumed), resumed, 'resume is a no-op outside pause');
});

test('advance never mutates the state it was given', () => {
  const state = inPlay();
  const snapshot = JSON.stringify(state);
  advance(state, [{ ...IDLE, right: true, kick: true }, { ...IDLE }]);
  assertEqual(JSON.stringify(state), snapshot, 'input state was mutated');
});

test('menu advance is inert', () => {
  const state = createMatch();
  const next = advance(state, [{ ...IDLE, kick: true }, { ...IDLE }]);
  assertEqual(next.tick, state.tick, 'menu should not tick');
  assertEqual(next.phase, 'menu', 'still in the menu');
});

test('every phase survives a JSON round-trip', () => {
  const goal = ballAt(inPlay(), IN_LEFT_GOAL, 600);
  const states = [
    createMatch(),
    createMatch({ phase: 'kickoff' }),
    inPlay(),
    advance(goal, IDLE_INPUTS),
    pauseMatch(inPlay()),
    inPlay({ phase: 'gameover', winner: 0 }),
  ];
  for (const state of states) {
    assertEqual(JSON.parse(JSON.stringify(state)), state, `phase ${state.phase}`);
  }
});

test('a finished match stays finished', () => {
  let state = inPlay({ clockTicks: 1, score: [3, 0] });
  state = advance(state, IDLE_INPUTS);
  const after = step(state, 120);
  assertEqual(after.phase, 'gameover', 'phase does not change');
  assertEqual(after.winner, 0, 'winner does not change');
  assertEqual(after.score, [3, 0], 'score does not change');
});

test('league rules allow a level match to finish as a draw', () => {
  let state = inPlay({
    clockTicks: 1,
    score: [1, 1],
    goldenGoalEnabled: false,
  });
  state = advance(state, IDLE_INPUTS);
  assertEqual(state.phase, 'gameover', 'league match should end at full time');
  assertEqual(state.goldenGoal, false, 'golden goal must stay disabled');
  assertEqual(state.winner, null, 'a league draw has no winner');
});

test('a bounded golden goal ends level and leaves the tie to penalties', () => {
  let state = inPlay({
    clockTicks: 1,
    score: [1, 1],
    goldenGoalEnabled: true,
    goldenGoalLimitTicks: 3,
  });
  state = advance(state, IDLE_INPUTS);
  assertEqual(state.phase, 'playing', 'golden goal should start');
  assertEqual(state.goldenGoal, true, 'golden goal armed');
  state = step(state, 2);
  assertEqual(state.phase, 'playing', 'still inside the golden goal limit');
  state = advance(state, IDLE_INPUTS);
  assertEqual(state.phase, 'gameover', 'limit should end the match');
  assertEqual(state.winner, null, 'level knockout match needs penalties');
});

test('league match options carry duration, names and a locked barrier layout', () => {
  let state = createMatch({
    phase: 'kickoff',
    durationTicks: 120,
    mapName: 'Classic Arena',
    teamNames: ['Hornets', 'Falcons'],
    background: './assets/background.png',
    barrierLayout: 'barrier2',
    barrierLocked: true,
    goldenGoalEnabled: false,
  });
  assertEqual(state.clockTicks, 120, 'league duration');
  assertEqual(state.mapName, 'Classic Arena', 'map name');
  assertEqual(state.teamNames, ['Hornets', 'Falcons'], 'team names');
  assertEqual(state.background, './assets/background.png', 'background');
  assertEqual(state.goldenGoalEnabled, false, 'league draws');
  assertEqual(state.barrierLayout, 'barrier2', 'starting layout');

  state = step(state, TIMING.kickoffTicks);
  assertEqual(state.phase, 'playing', 'match started');
  state = ballAt(state, IN_LEFT_GOAL, 600);
  state = advance(state, IDLE_INPUTS);
  state = step(state, TIMING.goalPauseTicks);
  assertEqual(state.phase, 'kickoff', 'kickoff after goal');
  assertEqual(state.barrierLayout, 'barrier2', 'locked layout survives kickoff');
});
