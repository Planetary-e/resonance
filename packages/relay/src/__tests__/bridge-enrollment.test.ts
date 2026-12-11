import { describe, expect, it } from 'vitest';
import { bridgeAnnouncement, bridgePolicy, matchesBridgeAnnouncement } from '../bridge-gateway.js';

describe('bridge directory enrollment', () => {
  const key = 'ab'.repeat(32);
  const proof = bridgeAnnouncement(key, 'link-a', 'applicant', 'directory');

  it('binds admission to the community, link and direction', () => {
    expect(matchesBridgeAnnouncement(bridgeAnnouncement(key, 'link-a', 'applicant', 'directory'), proof)).toBe(true);
    for (const other of [
      bridgeAnnouncement(key, 'link-b', 'applicant', 'directory'),
      bridgeAnnouncement(key, 'link-a', 'directory', 'applicant'),
      bridgeAnnouncement('cd'.repeat(32), 'link-a', 'applicant', 'directory'),
    ]) expect(matchesBridgeAnnouncement(other, proof)).toBe(false);
  });

  it('keeps storage admission explicit and rejects malformed secrets', () => {
    expect(bridgePolicy({directoryKey:key,targetIds:[]})).toEqual({directoryKey:key,targetIds:[],peerIds:[]});
    expect(() => bridgePolicy({targetIds:['*']})).toThrow();
    expect(() => bridgePolicy({directoryKey:'shared password',targetIds:[]})).toThrow();
  });
});
