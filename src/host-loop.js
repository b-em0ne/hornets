// Fixed-timestep helper + background-safe timer. The host simulation is driven
// by a tiny Web Worker interval (primary) or a MessageChannel ping-pong fallback,
// independent from requestAnimationFrame drawing.

export function createFixedStepper({
  hz = 60,
  maxCatchUpTicks = 8,
  onTick,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
} = {}) {
  const rate = Math.max(1, Number(hz) || 60);
  const stepSeconds = 1 / rate;
  const catchUp = Math.max(1, Math.floor(Number(maxCatchUpTicks) || 8));
  let last = now();
  let accumulator = 0;

  function tick(nowMs) {
    const time = typeof nowMs === 'number' ? nowMs : now();
    if (time < last) last = time;
    let delta = (time - last) / 1000;
    last = time;
    const maxDelta = catchUp * stepSeconds;
    if (delta > maxDelta) delta = maxDelta;
    if (delta < 0) delta = 0;
    accumulator += delta;
    let steps = 0;
    while (accumulator >= stepSeconds && steps < catchUp) {
      accumulator -= stepSeconds;
      steps += 1;
      if (typeof onTick === 'function') onTick(stepSeconds);
    }
    if (accumulator >= stepSeconds) accumulator = 0;
    return steps;
  }

  function reset(time = now()) {
    last = time;
    accumulator = 0;
  }

  return { tick, reset, stepSeconds };
}

export function createBackgroundTimer(callback, intervalMs = 8) {
  let stopped = false;
  let cleanup = () => {};

  if (
    typeof Worker === 'function' &&
    typeof Blob === 'function' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    try {
      const source = `
        let timer = 0;
        self.onmessage = (event) => {
          const type = event.data && event.data.type;
          if (type === 'start') {
            clearInterval(timer);
            timer = setInterval(() => self.postMessage('tick'), ${Math.max(1, Number(intervalMs) || 8)});
          } else if (type === 'stop') {
            clearInterval(timer);
          }
        };
      `;
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      const worker = new Worker(url);
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
      worker.onmessage = () => {
        if (!stopped) callback();
      };
      worker.postMessage({ type: 'start' });
      cleanup = () => {
        try {
          worker.postMessage({ type: 'stop' });
          worker.terminate();
        } catch {
          // already terminated
        }
      };
      return {
        kind: 'worker',
        stop() {
          if (stopped) return;
          stopped = true;
          cleanup();
        },
      };
    } catch {
      // fall through to MessageChannel
    }
  }

  if (typeof MessageChannel === 'function') {
    try {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        if (stopped) return;
        callback();
        if (!stopped) {
          try {
            channel.port2.postMessage(0);
          } catch {
            // closed
          }
        }
      };
      channel.port2.postMessage(0);
      return {
        kind: 'message-channel',
        stop() {
          if (stopped) return;
          stopped = true;
          try {
            channel.port1.close();
            channel.port2.close();
          } catch {
            // already closed
          }
        },
      };
    } catch {
      // fall through to setInterval
    }
  }

  const timer = setInterval(() => {
    if (!stopped) callback();
  }, Math.max(1, Number(intervalMs) || 8));
  return {
    kind: 'interval',
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
    },
  };
}
