/** DGB1 archive-to-live cut/head codec shared by the historical and original-source controls. */
import assert from 'node:assert/strict';
import {sign,verify,type Identity} from '../packages/core/src/index.js';
export type Header = {coarseSequence?: number; kind: 'cut' | 'head'; front: number; ready: boolean; at: number; tick: number;
  liveEpoch: Buffer; coarseDigest: Buffer; reference: Buffer; chain: Buffer};
export function encodeBridge(h: Header, identity: Identity, epoch:Buffer) {
  const raw = Buffer.alloc(192);
  raw.write('DGB1'); raw[4] = h.kind === 'cut' ? 1 : 2; raw[5] = h.front; raw[6] = Number(h.ready); raw[7] = 2;
  raw.writeBigUInt64BE(BigInt(h.at), 8); raw.writeUInt32BE(h.tick,16); raw.writeUInt32BE(h.coarseSequence ?? 36,20);
  epoch.copy(raw,24); h.liveEpoch.copy(raw,40); h.coarseDigest.copy(raw,48); h.reference.copy(raw,80);
  h.chain.copy(raw,112); Buffer.from(identity.publicKey).copy(raw,144);
  return Buffer.concat([raw,Buffer.from(sign(raw, identity.secretKey))]);
}
export function openBridge(raw: Buffer, front: number, kind: 'cut' | 'head', coarseSequence:number, epoch:Buffer, signer:Pick<Identity,'publicKey'>): Header {
  assert(raw.length === 256 && raw.toString('utf8',0,4) === 'DGB1');
  assert(raw[4] === (kind === 'cut' ? 1 : 2) && raw[5] === front && raw[6] <= 1 && raw[7] === 2);
  assert(raw.readUInt32BE(20) === coarseSequence && raw.subarray(24,40).equals(epoch) && raw.subarray(176,192).equals(Buffer.alloc(16)));
  assert(raw.subarray(144,176).equals(Buffer.from(signer.publicKey)) && verify(raw.subarray(0,192),raw.subarray(192),signer.publicKey));
  const at = Number(raw.readBigUInt64BE(8)); assert(Number.isSafeInteger(at));
  return {kind,front,ready:raw[6] === 1,at,tick:raw.readUInt32BE(16),
    liveEpoch:raw.subarray(40,48),coarseDigest:raw.subarray(48,80),reference:raw.subarray(80,112),chain:raw.subarray(112,144)};
}
