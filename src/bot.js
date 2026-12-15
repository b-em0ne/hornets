// Bot controller. It only ever returns the same {left,right,jump,kick} object a
// keyboard produces, so it goes through exactly the same physics and has no
// extra speed, power or reach. Decisions are deterministic for a given seed.
import { CONFIG } from './config.js';
import { hasEffect } from './augments.js';
import { clamp } from './math.js';
import { footPose, predictBallTrajectory } from './physics.js';

const C = CONFIG;
const W = C.world.width;
const MIN_X = C.player.radius + C.player.wallInset;
const MAX_X = W - C.player.radius - C.player.wallInset;
const DT = 1 / C.loop.ticksPerSecond;
const KICK_REACH = C.ball.radius + C.player.footRadius + C.player.kick.reachBonus;

// Small deterministic PRNG (mulberry32). No Math.random: replays and tests stay
// reproducible and the simulation remains a pure function of its inputs.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function snapshot(state, playerIndex) {
  const ball = state.ball;
  const pickup = state.augments?.pickup;
  return {
    ball: { x: ball.x, y: ball.y, vx: ball.vx, vy: ball.vy },
    meX: state.players[playerIndex].x,
    pickup: pickup ? { x: pickup.x, y: pickup.y } : null,
  };
}

export function createBot({
  difficulty = C.bot.defaultDifficulty,
  playerIndex = 1,
  seed = 1,
  preset: presetOverrides = null,
} = {}) {
  const base = C.bot.difficulties[difficulty] || C.bot.difficulties[C.bot.defaultDifficulty];
  const preset = presetOverrides ? { ...base, ...presetOverrides } : base;
  const difficultyName = presetOverrides ? 'custom' : difficulty;
  const attackDir = playerIndex === 0 ? 1 : -1;
  const random = mulberry32((seed ^ C.bot.seedSalt) >>> 0);

  const history = [];
  const historyLimit = Math.max(1, preset.reactionTicks) + 2;
  // How often the plan is refreshed. Deliberately independent of the reaction
  // delay: tying the two together made similar delays behave wildly differently.
  const replanTicks = Math.max(1, preset.replanTicks ?? C.bot.replanTicks);
  let tick = 0;
  let plan = { targetX: null, idle: false, allowJump: false, allowKick: false };
  let expertPlan = null;
  let planAge = 0;
  let jumpPulse = 0;
  let kickPulse = 0;

  function perceive() {
    const index = Math.max(0, history.length - 1 - preset.reactionTicks);
    return history[index];
  }

  function pathAt(path, index) {
    if (!path || !path.length) return null;
    const clamped = Math.max(0, Math.min(path.length - 1, Math.floor(index)));
    return path[clamped];
  }

  function isDangerous(ball) {
    const onMySide = attackDir > 0 ? ball.x < W / 2 : ball.x > W / 2;
    const comingAtMe =
      attackDir > 0 ? ball.vx < -preset.defensiveBallSpeed : ball.vx > preset.defensiveBallSpeed;
    return onMySide && comingAtMe;
  }

  function pickupIsSimpleAndSafe(pickup, ball, dangerous) {
    if (!pickup || dangerous) return false;
    const nearOwnGoal =
      attackDir > 0
        ? ball.x < preset.pickupSafetyDistance
        : ball.x > W - preset.pickupSafetyDistance;
    if (nearOwnGoal) return false;
    return Math.abs(pickup.x - ball.x) <= preset.pickupRange;
  }

  function makeExpertPlan(state, seen) {
    // Same ball step as the live game, with no players in the way, so wall,
    // floor, ceiling, crossbar and barrier bounces are all included.
    const path = predictBallTrajectory(seen.ball, state.barrierLayout, preset.predictionTicks);
    const dangerous = isDangerous(seen.ball);
    const mode = dangerous ? 'defend' : 'attack';
    const standOff =
      (C.player.radius + C.ball.radius) *
      (mode === 'defend' ? preset.clearStandOff : preset.shotStandOff);

    let pickupDir = 0;
    if (
      seen.pickup &&
      random() < preset.pickupChance &&
      pickupIsSimpleAndSafe(seen.pickup, seen.ball, dangerous)
    ) {
      pickupDir = seen.pickup.x >= seen.ball.x ? 1 : -1;
    }

    const mistake = random() < preset.mistakeChance;
    const idle = mistake && random() < preset.idleChance;
    const mistakeOffset = mistake && !idle ? (random() * 2 - 1) * preset.mistakeRange : 0;

    return {
      path,
      mode,
      standOff,
      pickupDir,
      idle,
      mistakeOffset,
      allowJump: random() < preset.jumpChance,
      allowKick: random() < preset.kickChance,
    };
  }

  function chooseIntercept(path, me, startIndex) {
    const end = Math.min(path.length - 1, startIndex + preset.interceptWindowTicks);
    for (let index = startIndex; index <= end; index += 1) {
      const point = path[index];
      const travel =
        C.player.moveSpeed * ((index - startIndex) * DT) + preset.interceptReachMargin;
      if (Math.abs(point.x - me.x) <= travel) return point;
    }
    return pathAt(path, end) || pathAt(path, path.length - 1);
  }

  function expertTargetX(me) {
    if (!expertPlan || expertPlan.idle) return me.x;
    const start = preset.reactionTicks + planAge;
    let target;

    if (expertPlan.pickupDir) {
      const point = pathAt(expertPlan.path, start + preset.planLookaheadTicks);
      target = point.x - expertPlan.pickupDir * expertPlan.standOff;
    } else if (expertPlan.mode === 'defend') {
      const intercept = chooseIntercept(expertPlan.path, me, start);
      target = intercept.x - attackDir * expertPlan.standOff;
      const line =
        (attackDir > 0 ? 0 : W) + attackDir * (C.player.radius + preset.defensiveLineOffset);
      target = attackDir > 0 ? Math.max(target, line) : Math.min(target, line);
    } else {
      const point = pathAt(expertPlan.path, start + preset.planLookaheadTicks);
      target = point.x - attackDir * expertPlan.standOff;
    }

    return clamp(target + expertPlan.mistakeOffset, MIN_X, MAX_X);
  }

  function expertShouldJump(me) {
    if (!expertPlan?.allowJump || !me.onGround) return false;
    const ball = pathAt(
      expertPlan.path,
      preset.reactionTicks + planAge + preset.jumpLeadTicks,
    );
    if (!ball) return false;
    const above = ball.y < me.y - C.player.radius * preset.jumpAboveFactor;
    const near = Math.abs(ball.x - me.x) < preset.jumpRange;
    const inFront =
      attackDir > 0
        ? ball.x > me.x - preset.frontTolerance
        : ball.x < me.x + preset.frontTolerance;
    return above && near && inFront;
  }

  function expertShouldKick(me, facing) {
    if (!expertPlan?.allowKick) return false;
    const start = preset.reactionTicks + planAge;
    const startSwing = clamp(me.foot?.swing || 0, 0, 1);
    const swingTicks = C.player.kick.swingTicks;
    const reach = KICK_REACH * preset.kickRange;

    for (let ahead = 1; ahead <= preset.kickLookaheadTicks; ahead += 1) {
      const ball = pathAt(expertPlan.path, start + ahead);
      if (!ball) break;
      const swing = Math.min(1, startSwing + ahead / swingTicks);
      const pose = footPose(me.x, me.y, facing, swing);
      const distance = Math.hypot(ball.x - pose.x, ball.y - pose.y);
      const inFront =
        attackDir > 0
          ? ball.x > me.x - preset.frontTolerance
          : ball.x < me.x + preset.frontTolerance;
      if (distance <= reach && inFront) return true;
    }
    return false;
  }

  function expertInput(state, me, seen) {
    if (!expertPlan || planAge >= preset.replanTicks) {
      expertPlan = makeExpertPlan(state, seen);
      planAge = 0;
    } else {
      planAge += 1;
    }

    const targetX = expertTargetX(me);
    let left = false;
    let right = false;
    if (!expertPlan.idle) {
      const dx = targetX - me.x;
      left = dx < -preset.deadzone;
      right = dx > preset.deadzone;
    }

    if (expertShouldJump(me)) {
      jumpPulse = Math.max(jumpPulse, preset.jumpHoldTicks);
    }

    const injured = hasEffect(state, 'injury', playerIndex);
    const facingAttack = attackDir > 0 ? me.facing > 0 : me.facing < 0;
    if (injured) {
      kickPulse = 0;
    } else if (me.kickCooldown <= 0 && kickPulse <= 0) {
      if (facingAttack) {
        if (expertShouldKick(me, me.facing)) {
          // Hold through the active swing, then release; this is the same tap
          // a human gets by pressing and letting go after the boot connects.
          kickPulse = Math.max(kickPulse, C.player.kick.swingTicks + 1);
          // Physics applies movement facing before starting a swing, so a
          // backward step on the press tick would kick toward our own goal.
          if (attackDir > 0) left = false;
          else right = false;
        }
      } else if (expertShouldKick(me, attackDir)) {
        // Only turn toward the opponent goal when the ball is actually about
        // to enter the boot's swing. Turning unconditionally fought the retreat
        // steering every tick and made the bot jitter left/right.
        left = attackDir < 0;
        right = attackDir > 0;
      }
    }

    const output = {
      left,
      right: right && !left,
      jump: jumpPulse > 0,
      kick: !injured && kickPulse > 0,
    };
    if (jumpPulse > 0) jumpPulse -= 1;
    if (kickPulse > 0) kickPulse -= 1;
    return output;
  }

  function makePlan(seen, myX) {
    const standOff = (C.player.radius + C.ball.radius) * preset.standOff;
    const predictedX = clamp(
      seen.ball.x + seen.ball.vx * preset.predictionSeconds,
      C.ball.radius,
      W - C.ball.radius,
    );

    let targetX = predictedX - attackDir * standOff;

    // Simple pickup awareness: a small chance to get behind the ball and try
    // to knock it into the flying pickup.
    if (seen.pickup && random() < C.augments.botInterestChance) {
      const towardPickup = seen.pickup.x >= seen.ball.x ? 1 : -1;
      targetX = predictedX - towardPickup * standOff;
    }

    // Never retreat all the way into your own net chasing a ball you cannot
    // catch. Stand on a defensive line and let the ball hit the head instead.
    const ownGoalLine = attackDir > 0 ? 0 : W;
    const defensiveLine = ownGoalLine + attackDir * (C.player.radius + 96);
    const comingAtMe = attackDir > 0 ? seen.ball.vx < -60 : seen.ball.vx > 60;
    const ballOnMySide = attackDir > 0 ? predictedX < W / 2 : predictedX > W / 2;
    if (ballOnMySide && comingAtMe) {
      targetX =
        attackDir > 0
          ? Math.max(targetX, defensiveLine)
          : Math.min(targetX, defensiveLine);
    }

    // Keep goal-side and hold the line against an incoming shot instead of
    // retreating with it. The ball then hits the head and rebounds. Weaker
    // bots do this less often, so they get beaten by shots.
    const incoming = attackDir > 0 ? seen.ball.vx < -20 : seen.ball.vx > 20;
    const goalSide = attackDir > 0 ? myX < seen.ball.x : myX > seen.ball.x;
    const shotClose = Math.abs(seen.ball.x - myX) < 190;
    const holdLine =
      incoming && goalSide && shotClose && random() < preset.blockChance;
    if (holdLine) targetX = myX;

    const mistake = random() < preset.mistakeChance;
    const idle = mistake && random() < preset.idleChance;
    if (mistake && !idle) {
      targetX += (random() * 2 - 1) * preset.mistakeRange;
    }

    return {
      targetX: clamp(targetX, MIN_X, MAX_X),
      idle,
      allowJump: random() < preset.jumpChance,
      allowKick: random() < preset.kickChance,
    };
  }

  function input(state) {
    tick += 1;
    history.push(snapshot(state, playerIndex));
    if (history.length > historyLimit) history.shift();

    const me = state.players[playerIndex];
    const seen = perceive();
    if (preset.expert) return expertInput(state, me, seen);

    if (plan.targetX === null || (tick - 1) % replanTicks === 0) {
      plan = makePlan(seen, me.x);
    }

    const ball = seen.ball;

    let left = false;
    let right = false;
    if (!plan.idle) {
      const dx = plan.targetX - me.x;
      left = dx < -preset.deadzone;
      right = dx > preset.deadzone;
    }

    // Own body state is known immediately; the ball is perceived with delay.
    // Only jump for a ball that is clearly overhead. Jumping at anything near
    // head height kept the bot airborne and let the ball roll into an empty net.
    const ballAbove = ball.y < me.y - C.player.radius * 0.9;
    const ballNear = Math.abs(ball.x - me.x) < C.player.radius + C.ball.radius + 60;
    if (plan.allowJump && me.onGround && ballAbove && ballNear) {
      jumpPulse = Math.max(jumpPulse, 3);
    }

    // The boot, not the head, is what strikes the ball. Aim the kick check at
    // where the foot is mid-swing, so the bot does not kick at balls it cannot
    // actually reach now that the shoe swings up to eye level.
    const swing = footPose(me.x, me.y, me.facing, 0.5);
    const distance = Math.hypot(ball.x - swing.x, ball.y - swing.y);
    const reach =
      (C.ball.radius + C.player.footRadius + C.player.kick.reachBonus) *
      preset.kickRange;
    const inFront = attackDir > 0 ? ball.x > me.x - 8 : ball.x < me.x + 8;
    // The kick travels along `facing`, so never kick while facing your own goal.
    const facingAttack = attackDir > 0 ? me.facing > 0 : me.facing < 0;
    if (plan.allowKick && me.kickCooldown <= 0 && distance < reach && inFront) {
      if (facingAttack) {
        // The bot only taps the kick button: just long enough for one swing.
        kickPulse = Math.max(kickPulse, C.player.kick.swingTicks + 1);
      } else if (me.onGround) {
        // Turn towards the opponent goal first; facing follows movement input.
        left = attackDir < 0;
        right = attackDir > 0;
      }
    }

    const injured = hasEffect(state, 'injury', playerIndex);
    const output = {
      left,
      right: right && !left,
      jump: jumpPulse > 0,
      kick: !injured && kickPulse > 0,
    };
    if (jumpPulse > 0) jumpPulse -= 1;
    if (kickPulse > 0) kickPulse -= 1;
    return output;
  }

  return { input, difficulty: difficultyName, playerIndex, preset };
}
