// Pure physics: input -> next state. No DOM, no canvas, no timers, no randomness.
import { CONFIG } from './config.js';
import { getBarrierRects } from './barriers.js';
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
// A ball must clear the whole crossbar radius to pass under it at the goal
// line; otherwise the front edge of the crossbar bounces it back into play.
const GOAL_ENTRY_BOTTOM = GOAL_TOP + C.ball.radius;
const DEPTH = C.field.goalDepth;
const PLAYER_REST_Y = G - C.player.radius;
const PLAYER_MIN_Y = C.field.ceilingY + C.player.radius;
const PLAYER_MIN_X = C.player.radius + C.player.wallInset;
const PLAYER_MAX_X = W - C.player.radius - C.player.wallInset;
// Players can step through the goal mouth into the net while their head is
// below the crossbar; inside the pocket they stay below the bar.
const PLAYER_POCKET_MIN_X = -DEPTH + C.player.radius + C.player.wallInset;
const PLAYER_POCKET_MAX_X = W + DEPTH - C.player.radius - C.player.wallInset;
const PLAYER_GOAL_CLEAR_Y = GOAL_TOP + C.player.radius;
const BALL_MIN_X = -DEPTH + C.ball.radius;
const BALL_MAX_X = W + DEPTH - C.ball.radius;
const BALL_MIN_Y = C.field.ceilingY + C.ball.radius;
const BALL_MAX_Y = G - C.ball.radius;
// Audio cues only: ignore the tiny gravity/rest contact a ball makes while
// sitting on a head, but count real headers and body touches.
const TOUCH_SOUND_MIN_IMPACT = 70;

const EMPTY_INPUT = Object.freeze({
  left: false,
  right: false,
  jump: false,
  kick: false,
  fireShot: false,
});

// A burning fire-shot ball may travel above the normal ball speed cap until
// its fire timer runs out; everything else (dribbles, headers, physics tests)
// stays on the standard cap.
function ballSpeedLimit(ball) {
  return (ball.fireTicks || 0) > 0
    ? Math.max(C.ball.maxSpeed, C.player.fireShot.maxSpeed)
    : C.ball.maxSpeed;
}

// Static collision geometry for the ball. The goal mouths are openings in the
// side walls; each pocket is a three-sided box behind the goal line.
const SEGMENTS = [
  { ax: -DEPTH, ay: G, bx: W + DEPTH, by: G, type: 'ground', bounce: C.ball.groundBounce, friction: C.ball.groundFrictionPerSecond },
  { ax: 0, ay: C.field.ceilingY, bx: W, by: C.field.ceilingY, type: 'wall', bounce: C.ball.ceilingBounce, friction: 0 },
  { ax: 0, ay: C.field.ceilingY, bx: 0, by: GOAL_ENTRY_BOTTOM, type: 'wall', bounce: C.ball.wallBounce, friction: 0 },
  { ax: W, ay: C.field.ceilingY, bx: W, by: GOAL_ENTRY_BOTTOM, type: 'wall', bounce: C.ball.wallBounce, friction: 0 },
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
    fireShot: src.fireShot === true,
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
  return { ...ball, idleTicks: ball.idleTicks || 0, fireTicks: ball.fireTicks || 0 };
}

// Clamp a player to the field, or to the goal pocket when they are under the
// crossbar (or already inside it). Inside the pocket the crossbar acts as a
// ceiling so a jumping head cannot pop out through the top of the net.
function applyPlayerBounds(player, wasInPocket) {
  if (wasInPocket && player.y < PLAYER_GOAL_CLEAR_Y) {
    player.y = PLAYER_GOAL_CLEAR_Y;
    if (player.vy < 0) player.vy = 0;
    player.onGround = false;
  }
  const canUsePocket = wasInPocket || player.y >= PLAYER_GOAL_CLEAR_Y;
  const minX = canUsePocket ? PLAYER_POCKET_MIN_X : PLAYER_MIN_X;
  const maxX = canUsePocket ? PLAYER_POCKET_MAX_X : PLAYER_MAX_X;
  if (player.x < minX) {
    player.x = minX;
    if (player.vx < 0) player.vx = 0;
  } else if (player.x > maxX) {
    player.x = maxX;
    if (player.vx > 0) player.vx = 0;
  }
}

function movePlayerWithinField(player, dx, dy) {
  const startX = player.x;
  const startY = player.y;
  const wasInPocket = startX < PLAYER_MIN_X || startX > PLAYER_MAX_X;
  player.x += dx;
  player.y = clamp(player.y + dy, PLAYER_MIN_Y, PLAYER_REST_Y);
  applyPlayerBounds(player, wasInPocket);
  player.onGround = player.y >= PLAYER_REST_Y - 0.01;
  if (player.onGround && player.vy > 0) player.vy = 0;
  return { x: player.x - startX, y: player.y - startY };
}

function separatePlayers(a, b) {
  const minDist = C.player.radius * 2;
  let nx = 1;
  let ny = 0;

  for (let pass = 0; pass < C.player.separationIterations; pass += 1) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const overlap = minDist - dist;
    if (overlap <= 0.01) break;

    if (dist > 1e-6) {
      nx = dx / dist;
      ny = dy / dist;
    }

    const half = overlap * 0.5;
    const movedA = movePlayerWithinField(a, -nx * half, -ny * half);
    const movedB = movePlayerWithinField(b, nx * half, ny * half);

    // If a player is against a wall, their share of the correction was lost.
    // Give the remainder to the other player instead of leaving an overlap.
    let remaining = overlap - ((movedB.x - movedA.x) * nx + (movedB.y - movedA.y) * ny);
    if (remaining > 0.01) {
      const extraB = movePlayerWithinField(b, nx * remaining, ny * remaining);
      remaining -= extraB.x * nx + extraB.y * ny;
    }
    if (remaining > 0.01) {
      const extraA = movePlayerWithinField(a, -nx * remaining, -ny * remaining);
      remaining -= -(extraA.x * nx + extraA.y * ny);
    }
    if (remaining > 0.01) {
      // Cornered pair: lift the higher head. There is always room upwards
      // except under the crossbar when a head is already inside the net.
      const upper = a.y <= b.y ? a : b;
      const inPocket = upper.x < PLAYER_MIN_X || upper.x > PLAYER_MAX_X;
      const minY = inPocket ? PLAYER_GOAL_CLEAR_Y : PLAYER_MIN_Y;
      upper.y = Math.max(minY, upper.y - remaining - 0.5);
      upper.vy = Math.min(upper.vy, 0);
      upper.onGround = false;
    }
  }

  // Bleed the approach velocity so pressing together does not keep rebuilding
  // the penetration every tick. This must only run while the two bodies are
  // actually in contact: at any distance it turned into a phantom push that
  // halved movement speed and damped jumps depending on where the other
  // player was standing.
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist > 1e-6 && dist <= minDist + 0.5) {
    nx = dx / dist;
    ny = dy / dist;
    const relativeNormal = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (relativeNormal < 0) {
      const impulse = relativeNormal * 0.5;
      a.vx = clamp(a.vx + impulse * nx, -C.player.moveSpeed, C.player.moveSpeed);
      a.vy += impulse * ny;
      b.vx = clamp(b.vx - impulse * nx, -C.player.moveSpeed, C.player.moveSpeed);
      b.vy -= impulse * ny;
    }
  }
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
  } else if (!input.jump && player.prevInput.jump && player.vy < 0) {
    // Releasing the jump key while rising cuts the jump short, so a tap is a
    // short hop and holding gives the full jump.
    player.vy *= k.jumpReleaseCut;
  }

  const kickPressed = input.kick && !player.prevInput.kick;
  const firePressed = input.fireShot && !player.prevInput.fireShot;
  if (!input.kick && !input.fireShot) player.kickHeld = false;
  if (
    firePressed &&
    player.kickCooldown <= 0 &&
    (player.fireShotCooldown || 0) <= 0
  ) {
    player.kickHeld = true;
    player.kickTicks = 0;
    player.kickCooldown = k.kick.durationTicks + k.kick.cooldownTicks;
    player.kickConnected = false;
    player.fireShotTicks = k.fireShot.durationTicks;
    player.fireShotCooldown = Math.max(
      1,
      Math.round(k.fireShot.cooldownSeconds * C.loop.ticksPerSecond),
    );
  } else if (kickPressed && player.kickCooldown <= 0) {
    player.kickHeld = true;
    player.kickTicks = 0;
    player.kickCooldown = k.kick.durationTicks + k.kick.cooldownTicks;
    player.kickConnected = false;
    player.fireShotTicks = 0;
  }

  const startX = player.x;
  const wasInPocket = startX < PLAYER_MIN_X || startX > PLAYER_MAX_X;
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

  applyPlayerBounds(player, wasInPocket);
  if ((player.x < PLAYER_MIN_X || player.x > PLAYER_MAX_X) && player.y >= PLAYER_GOAL_CLEAR_Y) {
    player.onGround = player.y >= PLAYER_REST_Y - 0.01;
  }

  player.prevInput = input;
}

// Boot position for a swing amount: 0 is resting flat on the ground under the
// chin, 1 is fully raised in front of the face at eye level. The leg pivots
// about the head, so the boot travels on a ~90 degree arc instead of sliding
// diagonally through the head. Exported so the bot aims at the same place the
// boot actually passes through.
export function footPose(x, y, facing, swing) {
  const k = C.player;
  const s = clamp(swing, 0, 1);
  const restR = Math.hypot(k.footForwardOffset, k.footRestY);
  const kickR = Math.hypot(k.shoeKickX, k.shoeKickY);
  const restA = Math.atan2(k.footRestY, k.footForwardOffset);
  const kickA = Math.atan2(k.shoeKickY, k.shoeKickX);
  const angle = lerp(restA, kickA, s);
  const reach = lerp(restR, kickR, s);
  return {
    x: x + facing * Math.cos(angle) * reach,
    y: y + Math.sin(angle) * reach,
  };
}

function updateFoot(player) {
  const kick = C.player.kick;
  const previous = clamp(player.foot?.swing || 0, 0, 1);
  let swing = previous;
  if (player.kickHeld) {
    player.kickTicks = Math.min(kick.swingTicks + 1, player.kickTicks + 1);
    swing = moveToward(previous, 1, 1 / kick.swingTicks);
  } else {
    player.kickTicks = 0;
    swing = moveToward(previous, 0, DT / kick.kickReturnTime);
  }
  player.foot = {
    ...footPose(player.x, player.y, player.facing, swing),
    swing,
    active:
      player.kickHeld && player.kickTicks > 0 && player.kickTicks <= kick.swingTicks,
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

// Ball-only barrier collision (circle vs axis-aligned rectangle or circle).
// Players are intentionally excluded: layouts must keep barriers above head
// reach.
function collideBarriers(ball, barriers, h) {
  if (!barriers || !barriers.length) return;
  const R = C.ball.radius;
  const e = C.ball.wallBounce;
  for (const barrier of barriers) {
    if (barrier.shape === 'circle') {
      const dx = ball.x - barrier.x;
      const dy = ball.y - barrier.y;
      const minDist = R + barrier.radius;
      const distSq = dx * dx + dy * dy;
      if (distSq >= minDist * minDist) continue;
      const dist = Math.sqrt(distSq);
      let nx = 0;
      let ny = -1;
      if (dist > 1e-6) {
        nx = dx / dist;
        ny = dy / dist;
      }
      const depth = minDist - dist;
      ball.x += nx * depth;
      ball.y += ny * depth;
      const vn = ball.vx * nx + ball.vy * ny;
      if (vn < 0) {
        ball.vx -= (1 + e) * vn * nx;
        ball.vy -= (1 + e) * vn * ny;
      }
      continue;
    }
    const rect = barrier;
    const nearestX = clamp(ball.x, rect.x, rect.x + rect.width);
    const nearestY = clamp(ball.y, rect.y, rect.y + rect.height);
    let dx = ball.x - nearestX;
    let dy = ball.y - nearestY;
    let dist = Math.sqrt(dx * dx + dy * dy);
    if (dist >= R) continue;

    let nx;
    let ny;
    let depth;
    if (dist > 1e-6) {
      nx = dx / dist;
      ny = dy / dist;
      depth = R - dist;
    } else {
      // Centre is inside the rectangle: push out through the closest edge.
      const left = ball.x - rect.x;
      const right = rect.x + rect.width - ball.x;
      const top = ball.y - rect.y;
      const bottom = rect.y + rect.height - ball.y;
      const min = Math.min(left, right, top, bottom);
      if (min === top) {
        nx = 0;
        ny = -1;
        depth = R + top;
      } else if (min === bottom) {
        nx = 0;
        ny = 1;
        depth = R + bottom;
      } else if (min === left) {
        nx = -1;
        ny = 0;
        depth = R + left;
      } else {
        nx = 1;
        ny = 0;
        depth = R + right;
      }
    }
    ball.x += nx * depth;
    ball.y += ny * depth;
    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      ball.vx -= (1 + e) * vn * nx;
      ball.vy -= (1 + e) * vn * ny;
    }
  }
}

function overlapsHead(ball, player, slack = 0.75) {
  const minDist = C.ball.radius + C.player.radius - slack;
  const dx = ball.x - player.x;
  const dy = ball.y - player.y;
  return dx * dx + dy * dy < minDist * minDist;
}

// Move the ball sideways out of a head. Used whenever resolving along the
// head-to-ball normal would push the ball through the floor or ceiling.
function horizontalEscape(ball, player, dx, minDist) {
  let side = Math.abs(dx) > 1e-6 ? Math.sign(dx) : player.facing || 1;
  const vertical = Math.min(Math.abs(ball.y - player.y), minDist - 0.5);
  const horizontal = Math.sqrt(Math.max(minDist * minDist - vertical * vertical, 0.25)) + 0.01;
  if (
    player.x + side * horizontal < BALL_MIN_X ||
    player.x + side * horizontal > BALL_MAX_X
  ) {
    side = -side;
  }
  ball.x = clamp(player.x + side * horizontal, BALL_MIN_X, BALL_MAX_X);
  return side;
}

function resolveBallHeadContact(ball, player, contacts) {
  const minDist = C.ball.radius + C.player.radius;
  const dx = ball.x - player.x;
  const dy = ball.y - player.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist >= minDist) return false;
  if (contacts) contacts.lastToucher = player.id;

  let nx = player.facing || 1;
  let ny = 0;
  if (dist > 1e-6) {
    nx = dx / dist;
    ny = dy / dist;
  }

  let targetX = player.x + nx * minDist;
  let targetY = player.y + ny * minDist;

  if (
    (ny > 0 && targetY > BALL_MAX_Y + 0.01) ||
    (ny < 0 && targetY < BALL_MIN_Y - 0.01)
  ) {
    // The ball is under a head (or over it at the ceiling): a downward/upward
    // resolution would leave the arena, so escape horizontally instead.
    nx = horizontalEscape(ball, player, dx, minDist);
    ny = 0;
  } else {
    if (targetX < BALL_MIN_X) {
      nx = Math.abs(nx);
      targetX = player.x + nx * minDist;
    } else if (targetX > BALL_MAX_X) {
      nx = -Math.abs(nx);
      targetX = player.x + nx * minDist;
    }
    ball.x = targetX;
    ball.y = targetY;
  }

  const relativeX = ball.vx - player.vx;
  const relativeY = ball.vy - player.vy;
  const vn = relativeX * nx + relativeY * ny;
  if (vn < 0) {
    if (contacts) {
      const impact = -vn;
      if (impact > (contacts.touchImpact || 0)) contacts.touchImpact = impact;
    }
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

function kickHitboxPoints(player, k) {
  const swing = clamp(player.foot.swing || 0, 0, 1);
  const start = Math.min(k.hitboxArcStart, swing);
  const samples = Math.max(1, k.hitboxArcSamples);
  const points = [];
  for (let i = 0; i <= samples; i += 1) {
    const s = start + ((swing - start) * i) / samples;
    const pose = footPose(player.x, player.y, player.facing, s);
    points.push({
      x: pose.x + player.facing * k.hitboxOffsetX,
      y: pose.y + k.hitboxOffsetY,
    });
  }
  points.push({
    x: player.foot.x + player.facing * k.hitboxOffsetX,
    y: player.foot.y + k.hitboxOffsetY,
  });
  return points;
}

function tryKick(ball, player, contacts) {
  if (!player.foot.active || player.kickConnected) return false;
  const k = C.player.kick;
  const isFireShot = (player.fireShotTicks || 0) > 0;
  const fireShot = C.player.fireShot;
  const reach =
    C.ball.radius +
    C.player.footRadius +
    k.reachBonus +
    (isFireShot ? fireShot.reachBonus : 0);
  const mobileKick = C.mobileProfile;

  let dx = ball.x - player.foot.x;
  let dy = ball.y - player.foot.y;
  let dist = Math.sqrt(dx * dx + dy * dy);
  if (mobileKick) {
    // Sweep the boot arc and use a larger lower/front hitbox around the shoe.
    let nearest = Infinity;
    for (const point of kickHitboxPoints(player, k)) {
      const px = ball.x - point.x;
      const py = ball.y - point.y;
      const d = Math.sqrt(px * px + py * py);
      if (d < nearest) {
        nearest = d;
        dx = px;
        dy = py;
        dist = d;
      }
    }
    if (nearest > reach) return false;
  } else if (dist > reach) {
    return false;
  }

  if (mobileKick) {
    const multiplier = isFireShot ? fireShot.powerMultiplier : 1;
    let vx = player.facing * k.kickPowerX * multiplier + player.vx * k.playerVelocityInfluence;
    let vy = -k.kickPowerY * multiplier + player.vy * k.playerVelocityInfluence;
    if (ball.y > player.foot.y) {
      // A bit more lift when the ball is below the foot.
      const below = clamp(
        (ball.y - player.foot.y) / (C.ball.radius + C.player.footRadius),
        0,
        1,
      );
      vy -= k.kickLiftBonus * below * multiplier;
    }
    ball.vx = vx;
    ball.vy = vy;
  } else {
    const ox = dist > 1e-6 ? dx / dist : player.facing;
    const oy = dist > 1e-6 ? dy / dist : -0.4;
    let vx = player.facing * 0.78 + ox * 0.5;
    let vy = -k.upBias + oy * 0.3;
    const len = Math.sqrt(vx * vx + vy * vy) || 1;
    vx /= len;
    vy /= len;

    const power = k.power * (isFireShot ? fireShot.powerMultiplier : 1);
    ball.vx = vx * power + player.vx * k.playerVelocityInfluence;
    ball.vy = vy * power + player.vy * k.playerVelocityInfluence;
  }
  ball.fireTicks = isFireShot ? fireShot.ballFireTicks : 0;
  clampSpeed(ball, ballSpeedLimit(ball));
  player.kickConnected = true;
  if (contacts) {
    contacts.lastToucher = player.id;
    contacts.kickCount = (contacts.kickCount || 0) + 1;
  }
  return true;
}

// Two heads with the ball trapped between them have no horizontal way out.
// Pop the ball above them with upward velocity instead.
function squeezeEscape(ball, players) {
  let top = Infinity;
  for (const player of players) top = Math.min(top, player.y);
  const clearance = C.ball.radius + C.player.radius + C.ball.squeezeClearance;
  const targetY = top - clearance;

  if (targetY >= BALL_MIN_Y) {
    // The pinch is symmetric: put the ball back between the two heads instead
    // of where the last sequential resolution left it. Otherwise the head
    // processed first (always player 0) nudged the ball towards the other
    // goal, and a kickoff pinch was a free goal for the left side.
    const count = players.length;
    ball.x = players.reduce((sum, player) => sum + player.x, 0) / count;
    ball.y = targetY;
    ball.vx = players.reduce((sum, player) => sum + player.vx, 0) / count;
    ball.vy = -C.ball.squeezePopSpeed;
    return;
  }

  // Squeezed against the ceiling: separate sideways instead.
  const left = Math.min(...players.map((player) => player.x));
  const right = Math.max(...players.map((player) => player.x));
  const leftX = left - clearance;
  const rightX = right + clearance;
  if (leftX >= BALL_MIN_X && (ball.x - leftX <= rightX - ball.x || rightX > BALL_MAX_X)) {
    ball.x = leftX;
    ball.vx = -Math.abs(ball.vx) - C.ball.squeezePopSpeed;
  } else if (rightX <= BALL_MAX_X) {
    ball.x = rightX;
    ball.vx = Math.abs(ball.vx) + C.ball.squeezePopSpeed;
  }
  ball.vy = Math.min(ball.vy, 0);
}

// Last line of defence: the ball must never be outside the arena. This should
// not trigger in normal play; if it does, the state records a warning so the
// shell can log it.
function enforceArenaSafetyNet(ball, warnings) {
  const outside =
    ball.x < BALL_MIN_X - 0.01 ||
    ball.x > BALL_MAX_X + 0.01 ||
    ball.y < BALL_MIN_Y - 0.01 ||
    ball.y > BALL_MAX_Y + 0.01;
  if (!outside) return;

  const where = `x=${ball.x.toFixed(1)}, y=${ball.y.toFixed(1)}`;
  ball.x = clamp(ball.x, BALL_MIN_X, BALL_MAX_X);
  ball.y = clamp(ball.y, BALL_MIN_Y, BALL_MAX_Y);
  if (ball.x <= BALL_MIN_X && ball.vx < 0) ball.vx = Math.abs(ball.vx);
  if (ball.x >= BALL_MAX_X && ball.vx > 0) ball.vx = -Math.abs(ball.vx);
  if (ball.y <= BALL_MIN_Y && ball.vy < 0) ball.vy = Math.abs(ball.vy);
  if (ball.y >= BALL_MAX_Y && ball.vy > 0) ball.vy = -Math.abs(ball.vy);
  clampSpeed(ball, ballSpeedLimit(ball));
  warnings.push(`ball escaped the arena at ${where}; returned to play`);
}

function stepBall(ball, players, contacts, barriers) {
  const warnings = [];
  let maxSpeed = ballSpeedLimit(ball);
  const speed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
  const steps = clamp(
    Math.ceil((speed * DT) / C.ball.maxSubstepDistance),
    1,
    C.ball.maxSubsteps,
  );
  const h = DT / steps;
  let grounded = false;

  for (let s = 0; s < steps; s += 1) {
    ball.vy += C.ball.gravity * h;

    const drag = Math.exp(-C.ball.airDragPerSecond * h);
    ball.vx *= drag;
    ball.vy *= drag;
    clampSpeed(ball, maxSpeed);

    ball.x += ball.vx * h;
    ball.y += ball.vy * h;

    // Resolve ball-vs-head and ball-vs-arena contacts iteratively, then clamp
    // the speed. Arena constraints are integrated in every pass and again last.
    for (let iteration = 0; iteration < C.ball.contactIterations; iteration += 1) {
      let touched = false;
      let pinched = false;

      for (let i = 0; i < players.length; i += 1) {
        if (!resolveBallHeadContact(ball, players[i], contacts)) continue;
        touched = true;
        // If resolving against one head pushes the ball into the other head,
        // the ball is trapped. Sequential resolution would just ping-pong it
        // between the two, so pop it up now.
        const other = players[1 - i];
        if (other && overlapsHead(ball, other)) {
          squeezeEscape(ball, [players[i], other]);
          pinched = true;
          break;
        }
      }

      for (const player of players) {
        if (tryKick(ball, player, contacts)) touched = true;
      }
      // A fire shot can start or be extinguished inside this contact pass, so
      // refresh the active speed cap before clamping the resulting velocity.
      maxSpeed = ballSpeedLimit(ball);
      if (collideArena(ball, h)) grounded = true;
      collideBarriers(ball, barriers, h);
      clampSpeed(ball, maxSpeed);

      if (pinched || !touched) break;
    }

    const trapping = players.filter((player) => overlapsHead(ball, player));
    if (trapping.length >= 2) squeezeEscape(ball, trapping);

    // Hard constraints last: floor, walls, crossbars, barriers and ceiling win.
    if (collideArena(ball, h)) grounded = true;
    collideBarriers(ball, barriers, h);
    clampSpeed(ball, maxSpeed);
  }

  enforceArenaSafetyNet(ball, warnings);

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
  }

  clampSpeed(ball, maxSpeed);
  return warnings;
}

// Ball-only trajectory preview used by the Expert bot. It runs the same
// collision/step code as the live ball (gravity, drag, walls, floor, ceiling,
// crossbars and the current barrier layout), just without players. This keeps
// the prediction honest: no special-case arcs and no extra knowledge.
export function predictBallTrajectory(ball, barrierLayout, ticks) {
  const sample = cloneBall(ball);
  const barriers = getBarrierRects(barrierLayout);
  const contacts = { lastToucher: null };
  const path = [{ x: sample.x, y: sample.y, vx: sample.vx, vy: sample.vy }];
  const steps = Math.max(0, Math.floor(ticks));
  for (let i = 0; i < steps; i += 1) {
    stepBall(sample, [], contacts, barriers);
    path.push({ x: sample.x, y: sample.y, vx: sample.vx, vy: sample.vy });
  }
  return path;
}

export function stepPhysics(state, inputs) {
  const source = Array.isArray(inputs) ? inputs : [];
  const players = state.players.map(clonePlayer);

  updatePlayer(players[0], source[0]);
  updatePlayer(players[1], source[1]);
  separatePlayers(players[0], players[1]);
  for (const player of players) updateFoot(player);

  const ball = cloneBall(state.ball);
  // Decay old fire before this tick's contacts so a shot started during this
  // tick keeps its full burn timer, and a normal kick can put fire out.
  if (ball.fireTicks > 0) ball.fireTicks -= 1;
  const contacts = { lastToucher: null };
  const barriers = getBarrierRects(state.barrierLayout);
  const warnings = stepBall(ball, players, contacts, barriers);

  for (const player of players) {
    if (player.kickCooldown > 0) player.kickCooldown -= 1;
    if (player.fireShotCooldown > 0) player.fireShotCooldown -= 1;
    if (player.fireShotTicks > 0) player.fireShotTicks -= 1;
  }

  const augments =
    state.augments && contacts.lastToucher !== null
      ? { ...state.augments, lastToucher: contacts.lastToucher }
      : state.augments;

  // Cumulative, serialisable sound counters: the shell compares them between
  // ticks/snapshots so every player (including an online guest) hears cues.
  const previousSfx = state.sfx || {};
  const kicked = (contacts.kickCount || 0) > 0;
  const touched = !kicked && (contacts.touchImpact || 0) >= TOUCH_SOUND_MIN_IMPACT;
  const sfx = {
    touch: (previousSfx.touch || 0) + (touched ? 1 : 0),
    kick: (previousSfx.kick || 0) + (kicked ? 1 : 0),
  };

  return {
    ...state,
    tick: state.tick + 1,
    players,
    ball,
    augments,
    sfx,
    warnings,
    events: [],
  };
}
