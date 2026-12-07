/** Fixed public metadata and independently verifiable per-destination feed records. */
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';

export function fixtureOriginBatches(width:number, keys=Array.from({length:5},()=>generateKeyPairSync('ed25519')), epoch=randomBytes(8)) {
  assert(keys.length===5 && epoch.length===8);
  const payloadSize=width*64, recordSize=16+payloadSize+64;
  function encode(front:number, sequence:number, payload:Buffer) {
    assert(payload.length===payloadSize && keys[front]);
    const header=Buffer.alloc(16);
    epoch.copy(header);
    header.writeUInt32BE(sequence,8);
    header[12]=front;header[13]=width;header[14]=1;
    const body=Buffer.concat([header,payload]);
    return Buffer.concat([body,sign(null,body,keys[front].privateKey)]);
  }
  function decode(front:number, sequence:number, record:Buffer) {
    assert(record.length===recordSize && record.subarray(0,8).equals(epoch) &&
      record.readUInt32BE(8)===sequence && record[12]===front && record[13]===width && record[14]===1 && record[15]===0);
    const body=record.subarray(0,-64);
    assert(verify(null,body,keys[front].publicKey,record.subarray(-64)),'invalid origin batch signature');
    return body.subarray(16);
  }
  return {recordSize,encode,decode};
}
