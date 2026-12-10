// Isolated boundary control using the relay's actual limiter and a deterministic wall clock.
import assert from 'node:assert/strict';
import { RateLimiter } from '../packages/relay/src/rate-limiter.js';

const source = 'transport:loopback-fixture';
const originalNow = Date.now;
let now = 0;
Date.now = () => now;
try {
  const limiter = new RateLimiter();
  // A different action can start the source window while leaving all discovery capacity free.
  assert.equal(limiter.check(source, 'search'), true);
  now = 59_999;
  const charge = () => limiter.check(source, 'discovery');
  for (let i = 0; i < 60; i++) assert.equal(charge(), true);
  assert.equal(charge(), false);
  now = 60_000;
  assert.equal(charge(), false);
  now = 60_001;
  for (let i = 0; i < 60; i++) assert.equal(charge(), true);
  now = 69_998; // Still inside the same 10-second foreground interval.
  assert.equal(charge(), false);
  // Pre-open one separate bucket per entry. Cell values are *accepted*
  // discovery units, charged separately so no batch atomicity is assumed.
  function availableInTenSeconds(starts: number[]) {
    const entries = starts.map(() => new RateLimiter());
    for (const [i, start] of starts.entries()) {
      now = start;
      assert.equal(entries[i].check(source, 'search'), true);
    }
    const accepted = [0, 0, 0];
    for (now = 59_999; now < 69_999; now++) {
      for (const [i, entry] of entries.entries()) {
        while (entry.check(source, 'discovery')) accepted[i]++;
      }
    }
    return accepted;
  }
  const aligned = availableInTenSeconds([0, 0, 0]);
  const staggered = availableInTenSeconds([0, 20_000, 40_000]);
  assert.deepEqual(aligned, [120, 120, 120]);
  assert.deepEqual(staggered, [120, 60, 60]);
  // Constructive gate-only boundary. This fixed route vector is a test
  // input; a live dispatcher must preserve its independent random draws.
  const routes = Array.from({ length: 106 }, (_, i) => i % 3);
  function exerciseForeground(start: number, previouslyUsed: number) {
    now = 0;
    const entries = Array.from({ length: 3 }, () => new RateLimiter());
    for (const entry of entries) {
      assert.equal(entry.checkMany(source, 'discovery', previouslyUsed), true);
    }
    const nextReset = 60_001;
    const deadline = start + 10_000;
    now = start;
    let completed = 0;
    for (const selected of routes) {
      // Ideal atomic reservation for three ordinary charges. The entry
      // enforces the same upper bound if they are transmitted separately.
      if (!entries[selected].checkMany(source, 'discovery', 3)) {
        if (now >= nextReset || nextReset >= deadline) break;
        now = nextReset;
        if (!entries[selected].checkMany(source, 'discovery', 3)) break;
      }
      completed++;
    }
    return completed;
  }
  const alignedBeforeReset = exerciseForeground(55_001, 10);
  const alignedAfterReset = exerciseForeground(60_001, 10);
  const busyBeforeReset = exerciseForeground(55_001, 30);
  assert.equal(alignedBeforeReset, 106);
  assert.equal(alignedAfterReset, 60);
  assert.equal(busyBeforeReset, 90);
  console.log(JSON.stringify({ aligned, staggered, alignedBeforeReset, alignedAfterReset, busyBeforeReset, acceptedUnits: 120, unitsPerRPC: 3, completeThreeUnitRPCs: 40,
    rejectedUnit121: true, exactBoundaryRejected: true, startMs: 59999, finalAttemptMs: 69998 }));
} finally {
  Date.now = originalNow;
}
