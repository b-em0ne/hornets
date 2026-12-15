// Ball-only obstacle layouts. Loaded from assets/barriers/barriers.json; player
// bodies never collide with barriers (barriers must sit above head reach).
import { CONFIG } from './config.js';

const FALLBACK_LAYOUTS = [
  { id: 'none', name: 'No Barriers', barriers: [] },
  {
    id: 'barrier1',
    name: 'Center Platform',
    barriers: [{ x: 490, y: 185, width: 300, height: 26 }],
  },
  {
    id: 'barrier2',
    name: 'Twin Platforms',
    barriers: [
      { x: 300, y: 230, width: 220, height: 24 },
      { x: 760, y: 230, width: 220, height: 24 },
    ],
  },
];

export const DEFAULT_BARRIER_LAYOUT = 'none';
const layouts = new Map();
let ordered = [];

function normalizeRect(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rect = {
    x: Number(raw.x),
    y: Number(raw.y),
    width: Number(raw.width),
    height: Number(raw.height),
  };
  if (!Object.values(rect).every(Number.isFinite)) return null;
  if (rect.width <= 0 || rect.height <= 0) return null;
  return rect;
}

function normalizeLayout(raw) {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
  const rects = Array.isArray(raw.barriers)
    ? raw.barriers.map(normalizeRect).filter(Boolean)
    : [];
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name ? raw.name : raw.id,
    barriers: rects,
  };
}

export function highestHeadTopY(config = CONFIG) {
  const jumpHeight =
    (config.player.jumpSpeed * config.player.jumpSpeed) / (2 * config.player.gravity);
  // Resting head centre is groundY - radius; at full jump its top is another
  // jumpHeight + radius higher.
  return config.field.groundY - config.player.radius * 2 - jumpHeight;
}

export function maxBarrierBottomY(config = CONFIG) {
  return highestHeadTopY(config) - config.barriers.barrierReachMargin;
}

export function validateBarrierLayout(layout, config = CONFIG, warn = console.warn) {
  const issues = [];
  const rects = layout?.barriers || [];
  const W = config.world.width;
  const ceiling = config.field.ceilingY;
  const ballDiameter = config.ball.radius * 2;
  const maxBottom = maxBarrierBottomY(config);
  const sideMargin = config.barriers.sideMargin;

  for (const [index, rect] of rects.entries()) {
    if (rect.y + rect.height > maxBottom + 1e-6) {
      issues.push(
        `barrier ${index} lowest edge ${rect.y + rect.height} is below max reach-safe ${maxBottom.toFixed(2)}`,
      );
    }
    if (rect.y - ceiling <= ballDiameter) {
      issues.push(`barrier ${index} ceiling gap is not larger than the ball`);
    }
    if (rect.x < sideMargin || rect.x + rect.width > W - sideMargin) {
      issues.push(`barrier ${index} is too close to the goals/walls`);
    }
    const mirror = {
      x: W - rect.x - rect.width,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    };
    const hasMirror = rects.some(
      (other) =>
        Math.abs(other.x - mirror.x) < 1e-6 &&
        Math.abs(other.y - mirror.y) < 1e-6 &&
        Math.abs(other.width - mirror.width) < 1e-6 &&
        Math.abs(other.height - mirror.height) < 1e-6,
    );
    if (!hasMirror) {
      issues.push(`barrier ${index} breaks left-right symmetry`);
    }
  }

  const sorted = [...rects].sort((a, b) => a.x - b.x);
  let previousRight = 0;
  for (const rect of sorted) {
    if (rect.x - previousRight <= ballDiameter) {
      issues.push('horizontal gap between barriers/wall is not larger than the ball');
    }
    previousRight = rect.x + rect.width;
  }
  if (sorted.length && W - previousRight <= ballDiameter) {
    issues.push('horizontal gap to the right wall is not larger than the ball');
  }

  if (issues.length && warn) {
    warn(`[hornets] Barrier layout "${layout?.id}" breaks the barrier rule:`, issues.join('; '));
  }
  return issues;
}

function installLayouts(list) {
  layouts.clear();
  ordered = list;
  for (const layout of list) layouts.set(layout.id, layout);
}

installLayouts(FALLBACK_LAYOUTS.map(normalizeLayout).filter(Boolean));

export async function loadBarrierLayouts(url = './assets/barriers/barriers.json') {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const rows = Array.isArray(data) ? data : Array.isArray(data?.layouts) ? data.layouts : [];
    const list = rows.map(normalizeLayout).filter(Boolean);
    if (!list.length) throw new Error('no barrier layouts');
    for (const layout of list) validateBarrierLayout(layout);
    installLayouts(list);
    return list;
  } catch (error) {
    console.warn('[hornets] barriers.json failed to load, using fallback layouts', error);
    return ordered;
  }
}

export function getBarrierLayout(id) {
  return layouts.get(id) || layouts.get(DEFAULT_BARRIER_LAYOUT) || ordered[0] || null;
}

export function getBarrierRects(id) {
  return getBarrierLayout(id)?.barriers || [];
}

export function pickBarrierLayout(seed, excludeId = null) {
  let a = (seed + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const roll = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  const list = ordered.length ? ordered : FALLBACK_LAYOUTS;
  const candidates = excludeId ? list.filter((layout) => layout.id !== excludeId) : list;
  const pool = candidates.length ? candidates : list;
  return pool[Math.floor(roll * pool.length) % pool.length].id;
}

export function circleHitsBarrier(x, y, radius, rect, margin = 0) {
  const left = rect.x - margin;
  const top = rect.y - margin;
  const right = rect.x + rect.width + margin;
  const bottom = rect.y + rect.height + margin;
  const nearestX = Math.min(Math.max(x, left), right);
  const nearestY = Math.min(Math.max(y, top), bottom);
  const dx = x - nearestX;
  const dy = y - nearestY;
  return dx * dx + dy * dy <= radius * radius;
}
