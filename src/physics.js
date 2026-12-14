// Pure physics: input -> next state. No DOM, no canvas, no timers, no randomness.
import { CONFIG } from './config.js';
import {
  clamp,
  clampSpeed,
  circleSegmentContact,
  lerp,
  moveToward,
} from './math.js';

const C = CONFIG;
const DT = 1 / C.loop.ticksPerSecond;
const W = C.world.width;
const G = C.field.groundY;
const GOAL_TOP = G - C.field.goalMouthHeight;
const DEPTH = C.field.goalDepth;
const PLAYER_REST_Y = G - C.player.radius;
const PLAYER_MIN_X = C.player.radius + C.player.wallInset;
const PLAYER_MAX_X = W - C.player.radius - C.player.wallInset;

const EMPTY_INPUT = Object.freeze({ left: false, right: false, jump: false, kick: false });

// Static collision geometry for the ball. The goal mouths are openings in the
// side walls; each pocket is a three-sided box behind the goal line.
const SEGMENTS = [
  { ax: -DEPTH, ay: G, bx: W + DEPTH, by: G, type: 'ground', bounce: C.ball.groundBounce, friction: C.ball.groundFrictionPerSecond },
  { ax: 0, ay: C.field.ceilingY, bx: W, by: C.field.ceilingY, type: 'wall', bounce: C.ball.ceilingBounce, friction: 0 },
  { ax: 0, ay: C.field.ceilingY, bx: 0, by: GOAL_TOP, type: 'wall', bounce: C.ball.wallBounce, friction: 0 },
  { ax: W, ay: C.field.ceilingY, bx: W, by: GOAL_TOP, type: 'wall', bounce: C.ball.wallBounce, friction: 0 },
  { ax: 0, ay: GOAL_TOP, bx: -DEPTH, by: GOAL_TOP, type: 'bar', bounce: C.ball.barBounce, friction: 0 },
  { ax: W, ay: GOAL_TOP, bx: W + DEPTH, by: GOAL_TOP, type: 'bar', bounce: C.ball.barBounce, friction: 0 },
  { ax: -DEPTH, ay: GOAL_TOP, bx: -DEPTH, by: G, type: 'wall', bounce: C.ball.wallBounce, friction: 0 },
  { ax: W + DEPTH, ay: GOAL_TOP, bx: W + DEPTH, by: G, type: 'wall', bounce: C.ball.wallBounce, friction: 0 },
];

export function sanitizeInput(input) {
  const src = input || EMPTY_INPUT;
  return {
    left: src.left === true,
    right: src.right === true,
    jump: src.jump === true,
    kick: src.kick === true,
  };
}

function clonePlayer(player) {
  return {
    ...player,
    prevInput: { ...(player.prevInput || EMPTY_INPUT) },
    foot: { ...(player.foot || { x: player.x, y: player.y, swing: 0, active: false }) },
  };
}

function cloneBall(ball) {
  return { ...ball, idleTicks: ball.idleTicks || 0 };
}

function clampPlayerToField(player) {
  if (player.y > PLAYER_REST_Y) {
    player.y = PLAYER_REST_Y;
    if (player.vy > 0) player.vy = 0;
    player.onGround = true;
  }
  const x = clamp(player.x, PLAYER_MIN_X, PLAYER_MAX_X);
  if (x !== player.x) player.x = x;
}

function updatePlayer(player, rawInput) {
  const input = sanitizeInput(rawInput);
  const k = C.player;
  const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);

  const accel = player.onGround ? k.groundAccel : k.airAccel;
  const decel = player.onGround ? k.groundDecel : k.airAccel * 0.65;
  if (dir !== 0) {
    player.vx = moveToward(player.vx, dir * k.moveSpeed, accel * DT);
    if (player.kickTicks <= 0) player.facing = dir;
  } else {
    player.vx = moveToward(player.vx, 0, decel * DT);
  }

  if (input.jump && !player.prevInput.jump && player.onGround) {
    player.vy = -k.jumpSpeed;
    player.onGround = false;
  }

  if (input.kick && !player.prevInput.kick && player.kickCooldown <= 0) {
    player.kickTicks = k.kick.durationTicks;
    player.kickCooldown = k.kick.durationTicks + k.kick.cooldownTicks;
    player.kickConnected = false;
  }

  player.vy = Math.min(player.vy + k.gravity * DT, k.maxFallSpeed);
  player.x += player.vx * DT;
  player.y += player.vy * DT;

  if (player.y >= PLAYER_REST_Y) {
    player.y = PLAYER_REST_Y;
    player.vy = 0;
    player.onGround = true;
  } else {
    player.onGround = false;
  }

  if (player.x < PLAYER_MIN_X) {
    player.x = PLAYER_MIN_X;
    player.vx = Math.max(0, player.vx);
  } else if (player.x > PLAYER_MAX_X) {
    player.x = PLAYER_MAX_X;
    player.vx = Math.min(0, player.vx);
  }

  player.prevInput = input;
}

function separatePlayers(a, b) {
  const minDist = C.player.radius * 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist >= minDist) return;

  let nx = 1;
  let ny = 0;
  if (dist > 1e-6) {
    nx = dx / dist;
    ny = dy / dist;
  }

  const push = (minDist - dist) * 0.5;
  a.x -= nx * push;
  a.y -= ny * push;
  b.x += nx * push;
  b.y += ny * push;
  clampPlayerToField(a);
  clampPlayerToField(b);

  const relativeNormal = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (relativeNormal < 0) {
    const impulse = relativeNormal * 0.5;
    a.vx += impulse * nx;
    a.vy += impulse * ny;
    b.vx -= impulse * nx;
    b.vy -= impulse * ny;
  }
}

function updateFoot(player) {
  const k = C.player;
  const duration = k.kick.durationTicks;
  const t = player.kickTicks > 0 ? 1 - player.kickTicks / duration : 0;
  const swing = Math.sin(Math.PI * clamp(t, 0, 1));
  player.foot = {
    x: player.x + player.facing * lerp(k.footRestX, k.footKickX, swing),
    y: player.y + lerp(k.footRestY, k.footKickY, swing),
    swing,
    active: player.kickTicks > 0 && swing > k.kick.activeThreshold,
  };
}

function collideArena(ball, h) {
  let grounded = false;
  for (const seg of SEGMENTS) {
    const contact = circleSegmentContact(
      ball.x,
      ball.y,
      C.ball.radius,
      seg.ax,
      seg.ay,
      seg.bx,
      seg.by,
    );
    if (!contact) continue;

    ball.x += contact.nx * contact.depth;
    ball.y += contact.ny * contact.depth;

    const vn = ball.vx * contact.nx + ball.vy * contact.ny;
    if (vn < 0) {
      const e = seg.bounce;
      ball.vx -= (1 + e) * vn * contact.nx;
      ball.vy -= (1 + e) * vn * contact.ny;

      if (seg.friction > 0) {
        const tx = -contact.ny;
        const ty = contact.nx;
        const vt = ball.vx * tx + ball.vy * ty;
        const keep = Math.exp(-seg.friction * h);
        ball.vx -= vt * (1 - keep) * tx;
        ball.vy -= vt * (1 - keep) * ty;
      }

      if (seg.type === 'ground' && Math.abs(ball.vy) < C.ball.restSpeed) {
        ball.vy = 0;
      }
    }

    if (seg.type === 'ground' && contact.ny < -0.5) grounded = true;
  }
  return grounded;
}

function collideBallWithHead(ball, player) {
  const minDist = C.ball.radius + C.player.radius;
  const dx = ball.x - player.x;
  const dy = ball.y - player.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist >= minDist) return false;

  let nx = player.facing || 1;
  let ny = 0;
  if (dist > 1e-6) {
    nx = dx / dist;
    ny = dy / dist;
  }

  ball.x = player.x + nx * minDist;
  ball.y = player.y + ny * minDist;

  const relativeX = ball.vx - player.vx;
  const relativeY = ball.vy - player.vy;
  const vn = relativeX * nx + relativeY * ny;
  if (vn < 0) {
    const e = C.ball.playerBounce;
    ball.vx -= (1 + e) * vn * nx;
    ball.vy -= (1 + e) * vn * ny;

    const tx = -ny;
    const ty = nx;
    const vt = (ball.vx - player.vx) * tx + (ball.vy - player.vy) * ty;
    ball.vx -= vt * 0.06 * tx;
    ball.vy -= vt * 0.06 * ty;
  }
  return true;
}

function tryKick(ball, player) {
  if (!player.foot.active || player.kickConnected) return;
  const k = C.player.kick;
  const reach = C.ball.radius + C.player.footRadius + k.reachBonus;
  const dx = ball.x - player.foot.x;
  const dy = ball.y - player.foot.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist > reach) return;

  const ox = dist > 1e-6 ? dx / dist : player.facing;
  const oy = dist > 1e-6 ? dy / dist : -0.4;
  let vx = player.facing * 0.78 + ox * 0.5;
  let vy = -k.upBias + oy * 0.3;
  const len = Math.sqrt(vx * vx + vy * vy) || 1;
  vx /= len;
  vy /= len;

  ball.vx = vx * k.power + player.vx * k.playerVelocityInfluence;
  ball.vy = vy * k.power + player.vy * k.playerVelocityInfluence;
  clampSpeed(ball, C.ball.maxSpeed);
  player.kickConnected = true;
}

function stepBall(ball, players) {
  const speed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
  const steps = clamp(
    Math.ceil((speed * DT) / C.ball.maxSubstepDistance),
    1,
    C.ball.maxSubsteps,
  );
  const h = DT / steps;
  let grounded = false;

  for (let s = 0; s < steps; s++) {
    ball.vy += C.ball.gravity * h;

    const drag = Math.exp(-C.ball.airDragPerSecond * h);
    ball.vx *= drag;
    ball.vy *= drag;
    clampSpeed(ball, C.ball.maxSpeed);

    ball.x += ball.vx * h;
    ball.y += ball.vy * h;

    if (collideArena(ball, h)) grounded = true;
    for (const player of players) collideBallWithHead(ball, player);
    for (const player of players) tryKick(ball, player);
    // A head can shove the ball into the ground or a wall; resolve solids again
    // so the ball never ends a tick embedded in the arena.
    if (collideArena(ball, h)) grounded = true;
    clampSpeed(ball, C.ball.maxSpeed);
  }

  // Squeeze escape: if the ball is still inside a head, push it out again.
  // Two heads pinning the ball resolve by lifting it clear on the final pass.
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const player of players) {
      const minDist = C.ball.radius + C.player.radius;
      const dx = ball.x - player.x;
      const dy = ball.y - player.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist >= minDist) continue;
      const nx = dist > 1e-6 ? dx / dist : 0;
      const ny = dist > 1e-6 ? dy / dist : -1;
      ball.x = player.x + nx * minDist;
      ball.y = player.y + ny * minDist;
      moved = true;
    }
    if (!moved) break;
  }

  for (const player of players) {
    const minDist = C.ball.radius + C.player.radius;
    const dx = ball.x - player.x;
    const dy = ball.y - player.y;
    if (dx * dx + dy * dy < (minDist - 0.5) * (minDist - 0.5)) {
      ball.y = player.y - minDist - 1;
      ball.vy = Math.min(ball.vy, -C.ball.stuck.nudgeLift);
      break;
    }
  }

  if (ball.y + C.ball.radius >= G - 2 && Math.abs(ball.vy) < 60) grounded = true;

  const restingSpeed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
  if (!grounded && restingSpeed < C.ball.stuck.speedThreshold) {
    ball.idleTicks += 1;
  } else {
    ball.idleTicks = 0;
  }

  if (ball.idleTicks > C.ball.stuck.ticksBeforeNudge) {
    const direction = ball.x < W / 2 ? 1 : -1;
    ball.vx += direction * C.ball.stuck.nudgeSpeed;
    ball.vy -= C.ball.stuck.nudgeLift;
    ball.idleTicks = 0;
    clampSpeed(ball, C.ball.maxSpeed);
  }
}

export function stepPhysics(state, inputs) {
  const source = Array.isArray(inputs) ? inputs : [];
  const players = state.players.map(clonePlayer);

  updatePlayer(players[0], source[0]);
  updatePlayer(players[1], source[1]);
  separatePlayers(players[0], players[1]);
  for (const player of players) updateFoot(player);

  const ball = cloneBall(state.ball);
  stepBall(ball, players);

  for (const player of players) {
    if (player.kickTicks > 0) player.kickTicks -= 1;
    if (player.kickCooldown > 0) player.kickCooldown -= 1;
  }

  return { ...state, tick: state.tick + 1, players, ball, events: [] };
}
