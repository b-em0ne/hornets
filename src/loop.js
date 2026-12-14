// Fixed-timestep loop: simulation ticks at a constant rate, rendering happens
// once per animation frame with an interpolation factor.
export function createLoop({
  ticksPerSecond,
  maxFrameSeconds,
  maxStepsPerFrame,
  onStep,
  onRender,
}) {
  const step = 1 / ticksPerSecond;
  let rafId = 0;
  let running = false;
  let last = 0;
  let accumulator = 0;

  function frame(now) {
    if (!last) last = now;
    const elapsed = Math.min((now - last) / 1000, maxFrameSeconds);
    last = now;
    accumulator += elapsed;

    let steps = 0;
    while (accumulator >= step && steps < maxStepsPerFrame) {
      accumulator -= step;
      steps += 1;
      onStep(step);
    }

    // Under heavy stalls, drop leftover time instead of spiralling.
    if (steps === maxStepsPerFrame) accumulator = 0;

    onRender(accumulator / step);

    if (running) rafId = requestAnimationFrame(frame);
  }

  function start() {
    if (running) return;
    running = true;
    last = 0;
    accumulator = 0;
    rafId = requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(rafId);
    rafId = 0;
  }

  return { start, stop, isRunning: () => running };
}
