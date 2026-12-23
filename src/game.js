// Match rules: phases, clock, goals, golden goal, kickoff resets.
// Pure functions only. The state object is never mutated.
import { CONFIG } from './config.js';
import {
  applyAugmentInputRules,
  resetAugments,
  stepAugments,
} from './augments.js';
import { stepPhysics } from './physics.js';
import { PHASES, createMatchState, kickoffState } from './state.js';

const TPS = CONFIG.loop.ticksPerSecond;
const DURATION_TICKS = Math.round(CONFIG.match.durationSeconds * TPS);
const KICKOFF_TICKS = Math.max(1, Math.round(CONFIG.match.kickoffSeconds * TPS));
const GOAL_PAUSE_TICKS = Math.max(1, Math.round(CONFIG.match.goalPauseSeconds * TPS));
const GOAL_TOP = CONFIG.field.groundY - CONFIG.field.goalMouthHeight;
const GOAL_LINE_INSET = CONFIG.field.goalLineInset;
const LEFT_GOAL_LINE = -GOAL_LINE_INSET;
const RIGHT_GOAL_LINE = CONFIG.world.width + GOAL_LINE_INSET;

export const TIMING = Object.freeze({
  durationTicks: DURATION_TICKS,
  kickoffTicks: KICKOFF_TICKS,
  goalPauseTicks: GOAL_PAUSE_TICKS,
});

export function createMatch(options = {}) {
  const phase = options.phase || PHASES.MENU;
  const bot = options.mode === 'bot';
  const mode = bot ? 'bot' : options.mode === 'online' ? 'online' : 'local';
  const durationTicks = Number.isFinite(options.durationTicks)
    ? Math.max(1, Math.round(options.durationTicks))
    : DURATION_TICKS;
  const goldenGoalLimitTicks = Number.isFinite(options.goldenGoalLimitTicks)
    ? Math.max(1, Math.round(options.goldenGoalLimitTicks))
    : null;
  return createMatchState({
    phase,
    phaseTicks: phase === PHASES.KICKOFF ? KICKOFF_TICKS : 0,
    clockTicks: durationTicks,
    goldenGoalEnabled: options.goldenGoalEnabled !== false,
    goldenGoalLimitTicks,
    mode,
    botDifficulty: bot
      ? options.botDifficulty || CONFIG.bot.defaultDifficulty
      : null,
    heads: options.heads,
    headTints: options.headTints,
    map: options.map,
    mapName: options.mapName,
    teamNames: options.teamNames,
    background: options.background,
    seed: options.seed,
    barrierLayout: options.barrierLayout,
    barrierLocked: options.barrierLocked === true,
  });
}

function finish(state, events) {
  const [a, b] = state.score;
  return {
    ...state,
    phase: PHASES.GAMEOVER,
    phaseTicks: 0,
    resumePhase: null,
    winner: a === b ? null : a > b ? 0 : 1,
    events,
  };
}

function tickClock(state, events) {
  if (state.goldenGoal) {
    if (state.goldenGoalLimitTicks) {
      const elapsed = (state.goldenGoalTicks || 0) + 1;
      if (elapsed >= state.goldenGoalLimitTicks) {
        return finish(
          { ...state, clockTicks: 0, goldenGoalTicks: elapsed },
          [...events, { type: 'end' }],
        );
      }
      return { ...state, goldenGoalTicks: elapsed, events };
    }
    return { ...state, events };
  }
  if (state.clockTicks <= 0) return state;
  const left = state.clockTicks - 1;
  if (left > 0) return { ...state, clockTicks: left, events };

  if (
    state.score[0] === state.score[1] &&
    CONFIG.match.goldenGoal &&
    state.goldenGoalEnabled !== false
  ) {
    return {
      ...state,
      clockTicks: 0,
      goldenGoal: true,
      goldenGoalTicks: 0,
      events: [...events, { type: 'golden' }],
    };
  }
  return finish({ ...state, clockTicks: 0 }, [...events, { type: 'end' }]);
}

export function advance(state, inputs) {
  const tick = state.tick + 1;

  switch (state.phase) {
    case PHASES.MENU:
    case PHASES.PAUSED:
    case PHASES.GAMEOVER:
      return { ...state, events: [], warnings: [] };

    case PHASES.KICKOFF: {
      if (state.phaseTicks > 1) {
        return { ...state, tick, phaseTicks: state.phaseTicks - 1, events: [], warnings: [] };
      }
      return {
        ...state,
        tick,
        phase: PHASES.PLAYING,
        phaseTicks: 0,
        events: [{ type: 'go' }],
        warnings: [],
      };
    }

    case PHASES.GOAL: {
      if (state.phaseTicks > 1) {
        return { ...state, tick, phaseTicks: state.phaseTicks - 1, events: [], warnings: [] };
      }
      if (state.goldenGoal) {
        return finish({ ...state, tick, warnings: [] }, [{ type: 'end' }]);
      }
      return {
        ...kickoffState({ ...state, tick }),
        phaseTicks: KICKOFF_TICKS,
        events: [{ type: 'kickoff' }],
      };
    }

    case PHASES.PLAYING: {
      let next = stepPhysics(state, applyAugmentInputRules(state, inputs));
      const events = [];

      const leftGoal = next.ball.x < LEFT_GOAL_LINE && next.ball.y > GOAL_TOP;
      const rightGoal = next.ball.x > RIGHT_GOAL_LINE && next.ball.y > GOAL_TOP;

      if (leftGoal || rightGoal) {
        const scorer = leftGoal ? 1 : 0;
        const score = [next.score[0], next.score[1]];
        score[scorer] += 1;
        return {
          ...next,
          phase: PHASES.GOAL,
          phaseTicks: GOAL_PAUSE_TICKS,
          lastScorer: scorer,
          score,
          augments: resetAugments(next.augments),
          events: [{ type: 'goal', scorer }],
        };
      }

      next = tickClock(next, events);
      if (next.phase === PHASES.PLAYING) next = stepAugments(next);
      return next;
    }

    default:
      return state;
  }
}

export function pauseMatch(state) {
  const pausable = [PHASES.PLAYING, PHASES.KICKOFF, PHASES.GOAL];
  if (!pausable.includes(state.phase)) return state;
  return {
    ...state,
    phase: PHASES.PAUSED,
    resumePhase: state.phase,
    events: [{ type: 'pause' }],
  };
}

export function resumeMatch(state) {
  if (state.phase !== PHASES.PAUSED || !state.resumePhase) return state;
  return {
    ...state,
    phase: state.resumePhase,
    resumePhase: null,
    events: [{ type: 'resume' }],
  };
}

export { KICKOFF_TICKS, GOAL_PAUSE_TICKS, DURATION_TICKS };
