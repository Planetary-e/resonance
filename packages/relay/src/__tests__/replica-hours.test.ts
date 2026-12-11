import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { ReplicaHours } from '../replica-hours.js';
import { prioritizeReplicaDiversity } from '../replica-diversity.js';

it('restores two-of-three completed UTC days and fills uncovered hours within domain priority', () => {
  const dir = mkdtempSync(join(tmpdir(), 'placement-hours-'));
  try {
    const history = new ReplicaHours(dir);
    const day = 86400000, hour = 3600000;
    for (const d of [1,2]) {
      history.observe(['day','duplicate'], d*day+9*hour);
      history.observe(['night'], d*day+23*hour);
    }
    history.observe(['transient'], 3*day+hour);
    const restored = new ReplicaHours(dir);
    const now = 4*day;
    expect(restored.mask('transient',now)).toBe(0);
    expect(restored.mask('night',now)).toBe(1 << 23);
    const peers = ['day','duplicate','night'].map(relayId => ({relayId,endpoint:'ws://localhost/'}));
    expect(prioritizeReplicaDiversity(peers,['day'],id=>restored.mask(id,now),1)[0].relayId).toBe('night');
    expect(restored.mask('night',now+2*day)).toBe(0);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
