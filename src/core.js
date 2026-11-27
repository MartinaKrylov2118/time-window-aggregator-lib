/**
 * Core aggregation logic.
 *
 * Design decision: events are bucketed by integer window index computed with
 * `Math.floor(timestamp / windowSizeMs)`. This gives fixed, aligned windows
 * that never drift, and it makes the bucket for a timestamp computable in O(1)
 * without remembering the previous event. The trade-off is that late events
 * always fall into their own historical bucket, so a consumer that wants
 * "everything since the last flush" must call `flush()` after feeding events.
 *
 * Events are NOT required to arrive in timestamp order. Out-of-order arrivals
 * are handled by keeping a Map keyed by window index; this is the awkward edge
 * most callers hit, so it is documented and tested.
 */

/**
 * Sum reducer. Accumulates numeric values.
 *
 * @param {number} acc - Running total.
 * @param {number} value - Incoming value.
 * @returns {number} New total.
 */
export function sumReducer(acc, value) {
  return acc + value;
}

/**
 * Count reducer. Ignores the value and counts events.
 *
 * @param {number} acc - Running count.
 * @param {number} _value - Incoming value (unused).
 * @returns {number} New count.
 */
export function countReducer(acc, _value) {
  return acc + 1;
}

/**
 * Mean reducer. Keeps a running mean using Welford's online algorithm so we
 * never need to store every value. The accumulator is a `{count, mean}` object.
 *
 * @param {{count: number, mean: number}} acc - Running accumulator.
 * @param {number} value - Incoming value.
 * @returns {{count: number, mean: number}} New accumulator.
 */
export function meanReducer(acc, value) {
  const count = acc.count + 1;
  const mean = acc.mean + (value - acc.mean) / count;
  return { count, mean };
}

/**
 * Aggregates timestamped events into fixed-size time windows.
 *
 * @example
 * const agg = new TimeWindowAggregator({ windowSizeMs: 1000, reducer: sumReducer, initial: 0 });
 * agg.add(0, 5);
 * agg.add(500, 7);
 * agg.flush(); // [{ start: 0, end: 1000, value: 12 }]
 */
export class TimeWindowAggregator {
  /**
   * @param {object} options
   * @param {number} options.windowSizeMs - Width of each window in milliseconds. Must be a positive finite number.
   * @param {(acc: any, value: any) => any} options.reducer - Folds a value into the accumulator.
   * @param {any} options.initial - Initial accumulator value. Must be a fresh value per bucket.
   * @param {() => number} [options.clock] - Returns the current time in ms. Defaults to Date.now. Injected so tests are deterministic.
   */
  constructor({ windowSizeMs, reducer, initial, clock = Date.now }) {
    if (typeof windowSizeMs !== 'number' || !Number.isFinite(windowSizeMs) || windowSizeMs <= 0) {
      throw new TypeError('windowSizeMs must be a positive finite number');
    }
    if (typeof reducer !== 'function') {
      throw new TypeError('reducer must be a function');
    }
    if (typeof clock !== 'function') {
      throw new TypeError('clock must be a function');
    }
    this.windowSizeMs = windowSizeMs;
    this.reducer = reducer;
    this.initial = initial;
    this.clock = clock;
    /** @type {Map<number, {acc: any, count: number}>} */
    this.buckets = new Map();
  }

  /**
   * Compute the window index for a timestamp. Exposed publicly because callers
   * often need to align their own data to the same grid.
   *
   * @param {number} timestamp
   * @returns {number}
   */
  windowIndex(timestamp) {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
      throw new TypeError('timestamp must be a finite number');
    }
    return Math.floor(timestamp / this.windowSizeMs);
  }

  /**
   * Add an event. Out-of-order timestamps are fine; each one lands in its own
   * bucket regardless of arrival order.
   *
   * @param {number} timestamp - Event time in milliseconds.
   * @param {any} value - Value to fold into the bucket.
   */
  add(timestamp, value) {
    const index = this.windowIndex(timestamp);
    let bucket = this.buckets.get(index);
    if (bucket === undefined) {
      bucket = { acc: this.initial, count: 0 };
      this.buckets.set(index, bucket);
    }
    bucket.acc = this.reducer(bucket.acc, value);
    bucket.count += 1;
  }

  /**
   * Return the current aggregate for a window without removing it.
   *
   * @param {number} index - Window index.
   * @returns {{start: number, end: number, value: any, count: number} | undefined}
   */
  peek(index) {
    const bucket = this.buckets.get(index);
    if (bucket === undefined) {
      return undefined;
    }
    return {
      start: index * this.windowSizeMs,
      end: (index + 1) * this.windowSizeMs,
      value: bucket.acc,
      count: bucket.count,
    };
  }

  /**
   * Return all windows that are closed as of the current clock time and remove
   * them from the internal buffer. A window is closed when `end <= now`.
   *
   * @returns {Array<{start: number, end: number, value: any, count: number}>} Closed windows, sorted by start time.
   */
  flush() {
    const now = this.clock();
    if (typeof now !== 'number' || !Number.isFinite(now)) {
      throw new TypeError('clock must return a finite number');
    }
    const closed = [];
    for (const [index, bucket] of this.buckets) {
      const end = (index + 1) * this.windowSizeMs;
      if (end <= now) {
        closed.push({
          start: index * this.windowSizeMs,
          end,
          value: bucket.acc,
          count: bucket.count,
        });
      }
    }
    closed.sort((a, b) => a.start - b.start);
    for (const window of closed) {
      this.buckets.delete(window.start / this.windowSizeMs);
    }
    return closed;
  }

  /**
   * Return the number of open buckets. Useful for diagnostics and tests.
   *
   * @returns {number}
   */
  size() {
    return this.buckets.size;
  }
}
