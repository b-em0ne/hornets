// Tiny assertion + registration harness shared by the browser and Node runners.
const tests = [];

export function test(name, fn) {
  tests.push({ name, fn });
}

export function assert(condition, message) {
  if (!condition) throw new Error(message || 'expected a truthy value');
}

export function assertClose(actual, expected, epsilon, message) {
  if (Math.abs(actual - expected) > epsilon) {
    throw new Error(`${message || 'values differ'}: got ${actual}, expected ${expected} ±${epsilon}`);
  }
}

export function assertEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error(`${message || 'values differ'}\n  got:      ${a}\n  expected: ${b}`);
  }
}

export async function runAll(onResult) {
  const results = [];
  for (const { name, fn } of tests) {
    const result = { name, pass: true, error: '' };
    try {
      await fn();
    } catch (error) {
      result.pass = false;
      result.error = error && error.stack ? error.stack : String(error);
    }
    results.push(result);
    if (onResult) onResult(result);
  }
  return results;
}

export function countTests() {
  return tests.length;
}
