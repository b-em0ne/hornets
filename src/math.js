// Small, dependency-free math helpers shared by physics and rendering.

export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function moveToward(value, target, maxDelta) {
  if (value < target) return Math.min(value + maxDelta, target);
  return Math.max(value - maxDelta, target);
}

export function length(x, y) {
  return Math.sqrt(x * x + y * y);
}

export function clampSpeed(vector, maxSpeed) {
  const speed = Math.sqrt(vector.vx * vector.vx + vector.vy * vector.vy);
  if (speed > maxSpeed && speed > 0) {
    const scale = maxSpeed / speed;
    vector.vx *= scale;
    vector.vy *= scale;
  }
  return vector;
}

export function expDamp(value, ratePerSecond, dt) {
  return value * Math.exp(-ratePerSecond * dt);
}

// Closest point on segment AB to point P, plus the squared distance.
export function closestPointOnSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  let t = 0;
  if (lengthSq > 0) {
    t = clamp(((px - ax) * dx + (py - ay) * dy) / lengthSq, 0, 1);
  }
  const x = ax + dx * t;
  const y = ay + dy * t;
  const ox = px - x;
  const oy = py - y;
  return { x, y, t, distSq: ox * ox + oy * oy };
}

// Circle vs line segment. Returns a contact normal pointing from the segment
// toward the circle center, and the depth of penetration.
export function circleSegmentContact(cx, cy, radius, ax, ay, bx, by) {
  const closest = closestPointOnSegment(cx, cy, ax, ay, bx, by);
  if (closest.distSq >= radius * radius) return null;

  const dist = Math.sqrt(closest.distSq);
  let nx;
  let ny;
  if (dist > 1e-6) {
    nx = (cx - closest.x) / dist;
    ny = (cy - closest.y) / dist;
  } else {
    // Degenerate: center exactly on the segment. Use the segment normal.
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    nx = -dy / len;
    ny = dx / len;
  }

  return { nx, ny, depth: radius - dist };
}
