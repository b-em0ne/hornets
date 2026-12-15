// Shared deterministic PRNG helpers (mulberry32). Serialisable state is just a
// uint32, so bots, augments and the league can resume identically from a save.
export function nextRandom(state) {
  let a = (state + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return {
    value: ((t ^ (t >>> 14)) >>> 0) / 4294967296,
    state: a,
  };
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function random() {
    const next = nextRandom(state);
    state = next.state;
    return next.value;
  };
}

export function shuffleCopy(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
