# time-window-aggregator-lib

Buckets timestamped events into fixed-size time windows and emits aggregate values as windows close.

## Usage

```js
import { TimeWindowAggregator, sumReducer } from 'time-window-aggregator-lib';

const agg = new TimeWindowAggregator({
  windowSizeMs: 1000,
  reducer: sumReducer,
  initial: 0,
  clock: () => Date.now(),
});

agg.add(0, 5);
agg.add(500, 7);
agg.add(1500, 2);

// Windows whose end time is at or before the clock are returned and removed.
// Call flush() on whatever cadence suits you; there is no timer inside.
const closed = agg.flush();
// [{ start: 0, end: 1000, value: 12, count: 2 }]
```

Exports:

- `TimeWindowAggregator` — the class. Methods: `add(timestamp, value)`, `flush()`, `peek(index)`, `windowIndex(timestamp)`, `size()`.
- `sumReducer(acc, value)` — adds numeric values.
- `countReducer(acc, value)` — counts events, ignoring the value.
- `meanReducer(acc, value)` — running mean, accumulator is `{ count, mean }`.

## Why this exists

Streaming code often needs per-interval totals without buffering every event forever. The obvious approach — keep a list of events and re-scan it on a timer — is O(n) per flush and grows without bound. This library keeps one accumulator per open window instead, so `add` is O(1) and memory is proportional to the number of open windows, not the number of events.

The trade-off: windows are aligned to the epoch, not to the first event. `windowIndex` is `Math.floor(timestamp / windowSizeMs)`, so a window always starts at a multiple of `windowSizeMs`. This makes bucketing stateless and lets out-of-order events land in the right place, but it means you cannot ask for "the last 10 seconds" — only "the 10-second window containing this timestamp".

## The awkward edge

Events may arrive out of order, and late events always land in their own historical bucket. If you `flush()` at time T and then an event arrives with a timestamp before T, it will open a new bucket for that old window; that bucket is already closed, so the next `flush()` will emit it. Callers that need strictly monotonic emission must drop late events themselves — the library does not guess a lateness policy for you.

A second edge: `flush()` compares `end <= now`, where `end` is `(index + 1) * windowSizeMs`. A window is emitted only once the clock has reached its end, so a window covering `[0, 1000)` is not returned until the clock reads at least 1000.

## Errors

The constructor throws `TypeError` for a non-positive or non-finite `windowSizeMs`, a non-function `reducer`, or a non-function `clock`. `add` and `windowIndex` throw `TypeError` for a non-finite timestamp. `flush` throws `TypeError` if the clock returns a non-finite number.

## Performance

The window keeps a bounded buffer, so `push` is constant time and memory does not
grow with the length of the stream. `peak` and `trough` are linear in the window
size, which is the trade that keeps `push` cheap.

