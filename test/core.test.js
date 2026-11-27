import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TimeWindowAggregator,
  sumReducer,
  countReducer,
  meanReducer,
} from '../src/index.js';

/**
 * A deterministic clock. We never touch Date.now in tests.
 */
function fixedClock(t) {
  return () => t;
}

test('sums events into aligned windows', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 1000,
    reducer: sumReducer,
    initial: 0,
    clock: fixedClock(2000),
  });
  agg.add(0, 5);
  agg.add(500, 7);
  agg.add(1500, 2);
  const windows = agg.flush();
  assert.deepEqual(windows, [
    { start: 0, end: 1000, value: 12, count: 2 },
    { start: 1000, end: 2000, value: 2, count: 1 },
  ]);
});

test('does not flush windows that are still open', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 1000,
    reducer: sumReducer,
    initial: 0,
    clock: fixedClock(1500),
  });
  agg.add(0, 1);
  agg.add(1000, 2);
  const windows = agg.flush();
  assert.deepEqual(windows, [{ start: 0, end: 1000, value: 1, count: 1 }]);
  assert.equal(agg.size(), 1);
});

test('handles out-of-order arrivals', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 100,
    reducer: sumReducer,
    initial: 0,
    clock: fixedClock(1000),
  });
  agg.add(250, 1);
  agg.add(50, 2);
  agg.add(150, 3);
  const windows = agg.flush();
  assert.deepEqual(windows, [
    { start: 0, end: 100, value: 2, count: 1 },
    { start: 100, end: 200, value: 3, count: 1 },
    { start: 200, end: 300, value: 1, count: 1 },
  ]);
});

test('flush removes closed windows and is idempotent', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 100,
    reducer: sumReducer,
    initial: 0,
    clock: fixedClock(500),
  });
  agg.add(0, 1);
  agg.add(100, 2);
  const first = agg.flush();
  assert.equal(first.length, 2);
  const second = agg.flush();
  assert.deepEqual(second, []);
  assert.equal(agg.size(), 0);
});

test('peek returns the current window without removing it', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 1000,
    reducer: sumReducer,
    initial: 0,
    clock: fixedClock(0),
  });
  agg.add(1500, 4);
  agg.add(1700, 6);
  assert.deepEqual(agg.peek(1), { start: 1000, end: 2000, value: 10, count: 2 });
  assert.equal(agg.peek(0), undefined);
  assert.equal(agg.size(), 1);
});

test('countReducer counts events', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 100,
    reducer: countReducer,
    initial: 0,
    clock: fixedClock(100),
  });
  agg.add(0, 'a');
  agg.add(1, 'b');
  agg.add(2, 'c');
  const windows = agg.flush();
  assert.deepEqual(windows, [{ start: 0, end: 100, value: 3, count: 3 }]);
});

test('meanReducer computes a running mean', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 100,
    reducer: meanReducer,
    initial: { count: 0, mean: 0 },
    clock: fixedClock(100),
  });
  agg.add(0, 2);
  agg.add(1, 4);
  agg.add(2, 6);
  const windows = agg.flush();
  assert.equal(windows.length, 1);
  assert.equal(windows[0].count, 3);
  assert.ok(Math.abs(windows[0].value.mean - 4) < 1e-9);
});

test('rejects an invalid window size', () => {
  for (const bad of [0, -1, NaN, Infinity, '100']) {
    assert.throws(
      () => new TimeWindowAggregator({ windowSizeMs: bad, reducer: sumReducer, initial: 0 }),
      TypeError,
    );
  }
});

test('rejects an invalid reducer', () => {
  assert.throws(
    () => new TimeWindowAggregator({ windowSizeMs: 100, reducer: 'nope', initial: 0 }),
    TypeError,
  );
});

test('rejects a non-finite timestamp', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 100,
    reducer: sumReducer,
    initial: 0,
    clock: fixedClock(0),
  });
  assert.throws(() => agg.add(NaN, 1), TypeError);
  assert.throws(() => agg.add(Infinity, 1), TypeError);
});

test('rejects a clock that returns a non-finite number', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 100,
    reducer: sumReducer,
    initial: 0,
    clock: () => NaN,
  });
  assert.throws(() => agg.flush(), TypeError);
});

test('windowIndex aligns timestamps to the grid', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 1000,
    reducer: sumReducer,
    initial: 0,
    clock: fixedClock(0),
  });
  assert.equal(agg.windowIndex(0), 0);
  assert.equal(agg.windowIndex(999), 0);
  assert.equal(agg.windowIndex(1000), 1);
  assert.equal(agg.windowIndex(2500), 2);
});

test('negative timestamps bucket correctly', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 100,
    reducer: sumReducer,
    initial: 0,
    clock: fixedClock(0),
  });
  agg.add(-1, 1);
  agg.add(-100, 2);
  const windows = agg.flush();
  assert.deepEqual(windows, [
    { start: -100, end: 0, value: 3, count: 2 },
  ]);
});

test('fractional window sizes are supported', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 2.5,
    reducer: sumReducer,
    initial: 0,
    clock: fixedClock(10),
  });
  agg.add(0, 1);
  agg.add(2.4, 2);
  agg.add(2.5, 3);
  const windows = agg.flush();
  assert.deepEqual(windows, [
    { start: 0, end: 2.5, value: 3, count: 2 },
    { start: 2.5, end: 5, value: 3, count: 1 },
  ]);
});

test('initial accumulator is not shared between buckets', () => {
  const agg = new TimeWindowAggregator({
    windowSizeMs: 100,
    reducer: meanReducer,
    initial: { count: 0, mean: 0 },
    clock: fixedClock(200),
  });
  agg.add(0, 10);
  agg.add(100, 20);
  const windows = agg.flush();
  assert.equal(windows.length, 2);
  assert.equal(windows[0].value.count, 1);
  assert.equal(windows[1].value.count, 1);
  assert.ok(Math.abs(windows[0].value.mean - 10) < 1e-9);
  assert.ok(Math.abs(windows[1].value.mean - 20) < 1e-9);
});
