/** Public evidence only. Recompute the signed archive range from every retained original live record. */
import assert from 'node:assert/strict';
import {readRecoveryBounded} from './dec026-recovery-witness.js';
import {sha} from './dec026-two-origin-source-state.js';
import {verifyArchive,RANGE} from './dec026-outage-source.js';
const directory=process.argv[2]??'docs/handover/2026-12-07/dec026-partial-outage';
const receipt=JSON.parse(readRecoveryBounded(directory+'/source.json',65536).toString());
const bytes=readRecoveryBounded(directory+'/source-archive.json',200000);
assert.equal(sha(bytes),receipt.publicBundleSHA256);
const e=JSON.parse(bytes.toString()),p=e.pin;
assert.equal(p.signer,receipt.sourceSigner);assert.equal(p.front,receipt.front);assert.equal(e.verifiedAt,receipt.cutoff);
const pin={front:p.front,signer:p.signer,from:p.from,liveEpoch:Buffer.from(p.liveEpoch,'hex'),archiveEpoch:Buffer.from(p.archiveEpoch,'hex')};
const all=Buffer.from(e.records,'base64');assert.equal(all.length,RANGE*208);
const archive={page:Buffer.from(e.page,'base64'),commitment:Buffer.from(e.commitment,'base64'),
  records:Array.from({length:RANGE},(_,i)=>all.subarray(i*208,(i+1)*208))};
const {chain}=verifyArchive(pin,archive,e.verifiedAt);
assert.equal(chain.toString('hex'),receipt.actualSignedChainSHA256);
assert.equal(sha(archive.commitment),receipt.rangeCommitmentSHA256);assert.equal(sha(archive.page),receipt.archiveSHA256);
assert.throws(()=>verifyArchive(pin,{...archive,records:archive.records.filter((_,i)=>i!==598)},e.verifiedAt));
console.log(JSON.stringify({records:RANGE,signedLiveBytes:all.length,archiveAndCommitmentBytes:archive.page.length+archive.commitment.length,
  rangeChain:chain.toString('hex'),publicBundleSHA256:sha(bytes),missing599Refused:true,historicalCutoffOnly:true}));
