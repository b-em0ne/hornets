// Data-driven augments. Add a new entry here to add another pickup/effect.
// State stays JSON-serialisable: only ids, positions and tick counters live in
// state.augments; the effect function is invoked by the fixed-step rules.
import { CONFIG } from './config.js';
import { circleHitsBarrier, getBarrierRects } from './barriers.js';
import { nextRandom } from './rng.js';

export { nextRandom };

const TPS = CONFIG.loop.ticksPerSecond;
const A = CONFIG.augments;

function applyTimedEffect(state, augmentId, targetIndex, durationTicks) {
  const effects = state.augments.effects.filter(
    (effect) => !(effect.augmentId === augmentId && effect.target === targetIndex),
  );
  // A second copy refreshes the timer instead of stacking.
  effects.push({ augmentId, target: targetIndex, ticksLeft: durationTicks });
  return { ...state, augments: { ...state.augments, effects } };
}

function applyInjury(state, targetIndex, durationTicks) {
  return applyTimedEffect(state, 'injury', targetIndex, durationTicks);
}

function applyFreeze(state, targetIndex, durationTicks) {
  // Stop horizontal momentum immediately so a frozen runner does not slide on
  // after the ice hits; gravity still applies if they were mid-jump.
  const players = Array.isArray(state.players)
    ? state.players.map((player, index) =>
        index === targetIndex ? { ...player, vx: 0, kickHeld: false } : player,
      )
    : state.players;
  return applyTimedEffect({ ...state, players }, 'freeze', targetIndex, durationTicks);
}

export const AUGMENTS = [
  {
    id: 'injury',
    name: 'Sakatlık',
    duration: 10, // seconds
    icon: null, // optional image path; renderer falls back to a generic pickup
    blocks: ['kick', 'fireShot'],
    effect: applyInjury,
  },
  {
    id: 'freeze',
    name: 'Donma',
    duration: 5, // seconds
    icon: './assets/ice.png',
    // Frozen heads cannot move, jump, kick or use a fire shot.
    blocks: ['left', 'right', 'jump', 'kick', 'fireShot'],
    effect: applyFreeze,
  },
];

export const AUGMENT_BY_ID = Object.fromEntries(AUGMENTS.map((augment) => [augment.id, augment]));

function rollRange(rng, min, max) {
  const roll = nextRandom(rng);
  const value = min + Math.floor(roll.value * (max - min + 1));
  return { value, rng: roll.state };
}

function secondsToTicks(seconds) {
  return Math.max(1, Math.round(seconds * TPS));
}

export function createAugmentState(seed = A.seed) {
  return resetAugments(null, seed);
}

export function resetAugments(augments, seed = A.seed) {
  const rng = augments && Number.isInteger(augments.rng) ? augments.rng : seed >>> 0;
  const next = rollRange(
    rng,
    secondsToTicks(A.firstSpawnMinSeconds),
    secondsToTicks(A.firstSpawnMaxSeconds),
  );
  return {
    rng: next.rng,
    spawnTicks: next.value,
    pickup: null,
    effects: [],
    lastToucher: null,
  };
}

function spawnPickup(augments, layoutId) {
  const minX = Math.ceil(A.bounds.minX);
  const maxX = Math.floor(A.bounds.maxX);
  const minY = Math.ceil(A.bounds.minY);
  const maxY = Math.floor(A.bounds.maxY);
  let rng = augments.rng;
  const pick = rollRange(rng, 0, AUGMENTS.length - 1);
  rng = pick.rng;
  const augment = AUGMENTS[pick.value];
  const barriers = getBarrierRects(layoutId);
  let px = minX;
  let py = minY;
  for (let attempt = 0; attempt < 48; attempt += 1) {
    const x = rollRange(rng, minX, maxX);
    rng = x.rng;
    const y = rollRange(rng, minY, maxY);
    rng = y.rng;
    px = x.value;
    py = y.value;
    const blocked = barriers.some((rect) =>
      circleHitsBarrier(px, py, A.pickupRadius, rect, 4),
    );
    if (!blocked) break;
  }
  const nextSpawn = rollRange(
    rng,
    secondsToTicks(A.spawnMinSeconds),
    secondsToTicks(A.spawnMaxSeconds),
  );
  rng = nextSpawn.rng;
  return {
    rng,
    spawnTicks: nextSpawn.value,
    pickup: {
      augmentId: augment.id,
      x: px,
      y: py,
      radius: A.pickupRadius,
      ttlTicks: secondsToTicks(A.pickupTtlSeconds),
    },
  };
}

export function effectTicks(state, augmentId, playerIndex) {
  const effect = state.augments?.effects?.find(
    (item) => item.augmentId === augmentId && item.target === playerIndex,
  );
  return effect ? Math.max(0, effect.ticksLeft) : 0;
}

export function hasEffect(state, augmentId, playerIndex) {
  return effectTicks(state, augmentId, playerIndex) > 0;
}

// Called once per PLAYING tick after physics and before the next tick: advances
// spawn/ttl/effect timers, spawns a pickup when due, and resolves ball pickup.
export function stepAugments(state) {
  if (!state.augments) return state;
  const current = state.augments;
  const effects = current.effects
    .map((effect) => ({ ...effect, ticksLeft: effect.ticksLeft - 1 }))
    .filter((effect) => effect.ticksLeft > 0);

  let pickup = current.pickup ? { ...current.pickup } : null;
  if (pickup) {
    pickup.ttlTicks -= 1;
    if (pickup.ttlTicks <= 0) pickup = null;
  }

  let rng = current.rng;
  let spawnTicks = current.spawnTicks - 1;
  if (spawnTicks <= 0 && !pickup) {
    const spawned = spawnPickup({ ...current, rng }, state.barrierLayout);
    rng = spawned.rng;
    spawnTicks = spawned.spawnTicks;
    pickup = spawned.pickup;
  }

  let next = {
    ...state,
    augments: { ...current, rng, spawnTicks, pickup, effects },
  };

  if (pickup) {
    const ball = state.ball;
    const dx = ball.x - pickup.x;
    const dy = ball.y - pickup.y;
    const reach = pickup.radius + CONFIG.ball.radius;
    if (dx * dx + dy * dy <= reach * reach) {
      const collector = current.lastToucher;
      next = { ...next, augments: { ...next.augments, pickup: null } };
      if (collector === 0 || collector === 1) {
        const target = 1 - collector;
        const augment = AUGMENT_BY_ID[pickup.augmentId];
        if (augment) {
          next = augment.effect(next, target, secondsToTicks(augment.duration));
        }
      }
    }
  }

  return next;
}

const INPUT_FIELDS = ['left', 'right', 'jump', 'kick', 'fireShot'];

// Input rules derived from active effects: each augment lists which input
// fields it blocks (Injury: kick/fire shot, Freeze: movement/jump/kick).
export function applyAugmentInputRules(state, inputs) {
  if (!state.augments?.effects?.length) return inputs;
  let changed = false;
  const output = inputs.map((input, playerIndex) => {
    let nextInput = input;
    for (const effect of state.augments.effects) {
      if (effect.target !== playerIndex || effect.ticksLeft <= 0) continue;
      const blocks = AUGMENT_BY_ID[effect.augmentId]?.blocks;
      if (!blocks) continue;
      for (const field of INPUT_FIELDS) {
        if (blocks.includes(field) && nextInput?.[field]) {
          nextInput = { ...nextInput, [field]: false };
          changed = true;
        }
      }
    }
    return nextInput;
  });
  return changed ? output : inputs;
}
