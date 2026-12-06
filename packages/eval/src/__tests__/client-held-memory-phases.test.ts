import { describe, expect, it } from 'vitest';
import { IntegratedMemoryPhases } from '../client-held-memory-phases.js';

describe('native memory phase marks', () => {
  it('distinguishes actual overlapping pair setup from foreground and never calls idle load foreground', () => {
    let now = 0;
    const journal = new IntegratedMemoryPhases('/unused', () => ++now);
    journal.phase('load');
    journal.activity(0, 'startup');
    journal.activity(1, 'startup');
    journal.activity(0, null);
    journal.activity(0, 'foreground');
    journal.activity(1, null);
    journal.activity(1, 'foreground');
    journal.activity(0, null); journal.activity(1, null);
    journal.phase('content'); journal.phase('shutdown'); journal.phase('post-shutdown');
    expect(journal.snapshot().events.map(row => row.phase)).toEqual([
      'setup', 'unknown', 'setup', 'mixed', 'foreground', 'unknown', 'content', 'shutdown', 'post-shutdown',
    ]);
    expect(journal.snapshot().overflow).toBe(false);
  });
  it('bounds schedule history and rejects unknown worker slots rather than silently dropping coverage', () => {
    let now = 0;
    const journal = new IntegratedMemoryPhases('/unused', () => ++now);
    for (let i = 0; i < 600; i++) journal.phase(i % 2 ? 'content' : 'load');
    expect(journal.snapshot().events).toHaveLength(512);
    expect(journal.snapshot().overflow).toBe(true);
    const invalid = new IntegratedMemoryPhases('/unused', () => ++now);
    invalid.activity(8, 'startup'); expect(invalid.snapshot().overflow).toBe(true);
  });
  it('keeps quiet/replay/probes unknown and snapshot mutation cannot alter retained timestamps', () => {
    let now = 100;
    const journal = new IntegratedMemoryPhases('/unused', () => ++now);
    journal.phase('discovery-quiet'); journal.phase('exact-replay'); journal.phase('failed-admission-probe');
    const snapshot = journal.snapshot(); snapshot.events[0].atMicros = 0;
    expect(journal.snapshot().events).toEqual([{ atMicros: 101, phase: 'setup' }, { atMicros: 102, phase: 'unknown' }]);
  });
});
