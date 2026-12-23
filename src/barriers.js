// Ball-only obstacle layouts (axis-aligned rectangles and circular bumpers).
// Loaded from assets/barriers/barriers.json; player bodies never collide with
// barriers (barriers must sit above head reach).
import { CONFIG } from './config.js';

const FALLBACK_LAYOUTS = [
  { id: 'none', name: 'Engel Yok', barriers: [] },
  {
    id: 'barrier1',
    name: 'Orta Platform',
    barriers: [{ x: 490, y: 185, width: 300, height: 26 }],
  },
  {
    id: 'barrier2',
    name: 'İkiz Platformlar',
    barriers: [
      { x: 300, y: 230, width: 220, height: 24 },
      { x: 760, y: 230, width: 220, height: 24 },
    ],
  },
  {
    id: 'barrier3',
    name: 'Gök Köprüsü',
    barriers: [{ x: 360, y: 96, width: 560, height: 22 }],
  },
  {
    id: 'barrier4',
    name: 'Yan Kanatlar',
    barriers: [
      { x: 180, y: 170, width: 180, height: 24 },
      { x: 920, y: 170, width: 180, height: 24 },
    ],
  },
  {
    id: 'barrier5',
    name: 'Merdiven',
    barriers: [
      { x: 180, y: 250, width: 220, height: 24 },
      { x: 470, y: 140, width: 140, height: 22 },
      { x: 670, y: 140, width: 140, height: 22 },
      { x: 880, y: 250, width: 220, height: 24 },
    ],
  },
  {
    id: 'barrier6',
    name: 'Yüzen Sütunlar',
    barriers: [
      { x: 300, y: 150, width: 64, height: 130 },
      { x: 916, y: 150, width: 64, height: 130 },
    ],
  },
  {
    id: 'barrier7',
    name: 'Köşe Tamponları',
    barriers: [
      { x: 180, y: 240, width: 90, height: 24 },
      { x: 1010, y: 240, width: 90, height: 24 },
    ],
  },
  {
    id: 'barrier8',
    name: 'Kademeli Platformlar',
    barriers: [
      { x: 180, y: 240, width: 140, height: 24 },
      { x: 390, y: 170, width: 110, height: 22 },
      { x: 550, y: 100, width: 180, height: 20 },
      { x: 780, y: 170, width: 110, height: 22 },
      { x: 960, y: 240, width: 140, height: 24 },
    ],
  },
  {
    id: 'barrier9',
    name: 'İkiz Kuleler',
    barriers: [
      { x: 430, y: 120, width: 120, height: 150 },
      { x: 730, y: 120, width: 120, height: 150 },
    ],
  },
  {
    id: 'barrier10',
    name: 'Alçak Köprü',
    barriers: [{ x: 420, y: 284, width: 440, height: 26 }],
  },
  {
    id: 'barrier11',
    name: 'Orta Halka',
    barriers: [{ shape: 'circle', x: 640, y: 180, radius: 56 }],
  },
  {
    id: 'barrier12',
    name: 'İkiz Halkalar',
    barriers: [
      { shape: 'circle', x: 430, y: 170, radius: 52 },
      { shape: 'circle', x: 850, y: 170, radius: 52 },
    ],
  },
];

export const DEFAULT_BARRIER_LAYOUT = 'none';
const layouts = new Map();
let ordered = [];

function normalizeBarrier(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.shape === 'circle' || raw.radius !== undefined) {
    const circle = {
      shape: 'circle',
      x: Number(raw.x),
      y: Number(raw.y),
      radius: Number(raw.radius),
    };
    if (![circle.x, circle.y, circle.radius].every(Number.isFinite)) return null;
    if (circle.radius <= 0) return null;
    return circle;
  }
  const rect = {
    shape: 'rect',
    x: Number(raw.x),
    y: Number(raw.y),
    width: Number(raw.width),
    height: Number(raw.height),
  };
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null;
  if (rect.width <= 0 || rect.height <= 0) return null;
  return rect;
}

function normalizeLayout(raw) {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
  const shapes = Array.isArray(raw.barriers)
    ? raw.barriers.map(normalizeBarrier).filter(Boolean)
    : [];
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name ? raw.name : raw.id,
    barriers: shapes,
  };
}

function barrierBounds(barrier) {
  if (barrier.shape === 'circle') {
    return {
      left: barrier.x - barrier.radius,
      right: barrier.x + barrier.radius,
      top: barrier.y - barrier.radius,
      bottom: barrier.y + barrier.radius,
    };
  }
  return {
    left: barrier.x,
    right: barrier.x + barrier.width,
    top: barrier.y,
    bottom: barrier.y + barrier.height,
  };
}

function sameBarrier(a, b) {
  if ((a.shape || 'rect') !== (b.shape || 'rect')) return false;
  if (a.shape === 'circle') {
    return (
      Math.abs(a.x - b.x) < 1e-6 &&
      Math.abs(a.y - b.y) < 1e-6 &&
      Math.abs(a.radius - b.radius) < 1e-6
    );
  }
  return (
    Math.abs(a.x - b.x) < 1e-6 &&
    Math.abs(a.y - b.y) < 1e-6 &&
    Math.abs(a.width - b.width) < 1e-6 &&
    Math.abs(a.height - b.height) < 1e-6
  );
}

function mirrorBarrier(barrier, width) {
  if (barrier.shape === 'circle') {
    return {
      shape: 'circle',
      x: width - barrier.x,
      y: barrier.y,
      radius: barrier.radius,
    };
  }
  return {
    shape: 'rect',
    x: width - barrier.x - barrier.width,
    y: barrier.y,
    width: barrier.width,
    height: barrier.height,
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
  const shapes = layout?.barriers || [];
  const W = config.world.width;
  const ceiling = config.field.ceilingY;
  const ballDiameter = config.ball.radius * 2;
  const maxBottom = maxBarrierBottomY(config);
  const sideMargin = config.barriers.sideMargin;

  for (const [index, barrier] of shapes.entries()) {
    const bounds = barrierBounds(barrier);
    if (bounds.bottom > maxBottom + 1e-6) {
      issues.push(
        `barrier ${index} lowest edge ${bounds.bottom} is below max reach-safe ${maxBottom.toFixed(2)}`,
      );
    }
    if (bounds.top - ceiling <= ballDiameter) {
      issues.push(`barrier ${index} ceiling gap is not larger than the ball`);
    }
    if (bounds.left < sideMargin || bounds.right > W - sideMargin) {
      issues.push(`barrier ${index} is too close to the goals/walls`);
    }
    const mirror = mirrorBarrier(barrier, W);
    const hasMirror = shapes.some((other) => sameBarrier(other, mirror));
    if (!hasMirror) {
      issues.push(`barrier ${index} breaks left-right symmetry`);
    }
  }

  const sorted = [...shapes].sort(
    (a, b) => barrierBounds(a).left - barrierBounds(b).left,
  );
  let previousRight = 0;
  for (const barrier of sorted) {
    const bounds = barrierBounds(barrier);
    if (bounds.left - previousRight <= ballDiameter) {
      issues.push('horizontal gap between barriers/wall is not larger than the ball');
    }
    previousRight = bounds.right;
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

export function getBarrierLayouts() {
  return ordered.length ? ordered : FALLBACK_LAYOUTS;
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

export function circleHitsBarrier(x, y, radius, barrier, margin = 0) {
  if (barrier.shape === 'circle') {
    const dx = x - barrier.x;
    const dy = y - barrier.y;
    const reach = radius + barrier.radius + margin;
    return dx * dx + dy * dy <= reach * reach;
  }
  const left = barrier.x - margin;
  const top = barrier.y - margin;
  const right = barrier.x + barrier.width + margin;
  const bottom = barrier.y + barrier.height + margin;
  const nearestX = Math.min(Math.max(x, left), right);
  const nearestY = Math.min(Math.max(y, top), bottom);
  const dx = x - nearestX;
  const dy = y - nearestY;
  return dx * dx + dy * dy <= radius * radius;
}
