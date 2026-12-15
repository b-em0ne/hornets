// Data-driven augments. Add a new entry here to add another pickup/effect.
// State stays JSON-serialisable: only ids, positions and tick counters live in
// state.augments; the effect function is invoked by the fixed-step rules.
import { CONFIG } from './config.js';

const TPS = CONFIG.loop.ticksPerSecond;
const A = CONFIG.augments;

function applyInjury(state, targetIndex, durationTicks) {
  const effects = state.augments.effects.filter(
    (effect) => !(effect.augmentId === 'injury' && effect.target === targetIndex),
  );
  // A second injury refreshes the timer instead of stacking.
  effects.push({ augmentId: 'injury', target: targetIndex, ticksLeft: durationTicks });
  return { ...state, augments: { ...state.augments, effects } };
}

export const AUGMENTS = [
  {
    id: 'injury',
    name: 'Injury',
    duration: 10, // seconds
    icon: null, // optional image path; renderer falls back to a generic pickup
    blocks: ['kick'],
    effect: applyInjury,
  },
];

export const AUGMENT_BY_ID = Object.fromEntries(AUGMENTS.map((augment) => [augment.id, augment]));

export function nextRandom(rng) {
  let a = (rng + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return {
    value: ((t ^ (t >>> 14)) >>> 0) / 4294967296,
    rng: a,
  };
}

function rollRange(rng, min, max) {
  const roll = nextRandom(rng);
  const value = min + Math.floor(roll.value * (max - min + 1));
  return { value, rng: roll.rng };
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
    secondsToTicks(A.spawnMinSeconds),
    secondsToTicks(A.spawnMaxSeconds),
  );
  return {
    rng: next.rng,
    spawnTicks: next.value,
    pickup: null,
    effects: [],
    lastToucher: null,
  };
}

function spawnPickup(augments) {
  const minX = A.bounds.minX;
  const maxX = A.bounds.maxX;
  const minY = A.bounds.minY;
  const maxY = A.bounds.maxY;
  let rng = augments.rng;
  const pick = rollRange(rng, 0, AUGMENTS.length - 1);
  rng = pick.rng;
  const augment = AUGMENTS[pick.value];
  const x = rollRange(rng, Math.ceil(minX), Math.floor(maxX));
  rng = x.rng;
  const y = rollRange(rng, Math.ceil(minY), Math.floor(maxY));
  rng = y.rng;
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
      x: x.value,
      y: y.value,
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
    const spawned = spawnPickup({ ...current, rng });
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

// Input rules derived from active effects (currently Injury blocks kick).
export function applyAugmentInputRules(state, inputs) {
  if (!state.augments?.effects?.length) return inputs;
  let changed = false;
  const output = inputs.map((input, playerIndex) => {
    let nextInput = input;
    for (const effect of state.augments.effects) {
      if (effect.target !== playerIndex || effect.ticksLeft <= 0) continue;
      const augment = AUGMENT_BY_ID[effect.augmentId];
      if (!augment?.blocks || !input.kick) continue;
      if (augment.blocks.includes('kick') && nextInput.kick) {
        nextInput = { ...nextInput, kick: false };
        changed = true;
      }
    }
    return nextInput;
  });
  return changed ? output : inputs;
}
