/**
 * Public entry point for time-window-aggregator-lib.
 *
 * The library is intentionally split into two modules: `core.js` holds the
 * aggregation logic and `index.js` re-exports the public surface. Keeping the
 * split means the test file can import from the package root, which is what a
 * consumer would do, while still allowing the implementation to grow without
 * changing the public names.
 */
export { TimeWindowAggregator, sumReducer, countReducer, meanReducer } from './core.js';
