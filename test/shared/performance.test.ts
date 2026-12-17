import { expect, it } from 'vitest';
import { cpuLoad } from '../../src/shared/performance.js';

it('measures CPU load over the sampled interval', () => {
  expect(cpuLoad({ idle: 20, total: 100 }, { idle: 95, total: 200 })).toBe(25);
});

it('returns no CPU reading when the counters do not advance or reset', () => {
  const previous = { idle: 20, total: 100 };
  expect(cpuLoad(previous, previous)).toBeNull();
  expect(cpuLoad(previous, { idle: 10, total: 110 })).toBeNull();
});
