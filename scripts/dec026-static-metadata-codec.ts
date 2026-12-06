/** Offline fixture only: immutable schema syntax, never a descriptor/key/address dictionary. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
export const SLOTS = { 'peer-request': 320, 'entry-response': 2816,
  'indirect-request': 384, 'destination-response': 1024, 'indirect-response': 1280 } as const;
export type Phase = keyof typeof SLOTS;
const phases = Object.keys(SLOTS) as Phase[];
// Public protocol field names and fixed enum literals only. No trained corpus or runtime input.
export const SCHEMA_DICTIONARY = Buffer.from([
 'type version kind request response requestId requestKey supportedGroups maxPeers createdAt expiresAt signature',
 'relay_peer_request relay-peer-request relay_peer_response relay-peer-response responderId responderKey transportKey descriptors',
 'private_discovery_request private_discovery_response targetEndpoint peerRequest destinationRemoteAddress peerResponse',
 'id from timestamp payload relayId relayKey sequence endpoints reachability direct capabilities storesPublications storesMailboxes answersQueries forwardsQueries replicaExchange storage capacityBytes availableBytes issuedAt',
 'keyId publicKey algorithm hpke-kem-x25519-sha256 relay-transport-key attestation',
].map(line => line.split(' ').map(word => '"'+word+'":').join(',')).join('') + '{"version":1,"kind":"","request":{},"response":{},"descriptors":[],"supportedGroups":[],"capabilities":{},"storage":{}}');
const HEADER=43, MAX=65536, magic=Buffer.from('RSM1');
export const measurements: Array<{phase:Phase;originalBytes:number;compressedBytes:number;slotBytes:number;overflow:boolean}>=[];
export function packStaticMetadata(raw:string,phase:Phase):Buffer {
 const bytes=Buffer.from(raw);assert(bytes.length<=MAX,'restored limit');
 const compressed=deflateRawSync(bytes,{dictionary:SCHEMA_DICTIONARY,level:9});
 const size=SLOTS[phase];measurements.push({phase,originalBytes:bytes.length,compressedBytes:compressed.length,slotBytes:size,overflow:compressed.length>size-HEADER});
 assert(compressed.length<=size-HEADER,'static phase slot overflow');
 const wire=Buffer.alloc(size);magic.copy(wire);wire[4]=phases.indexOf(phase);wire.writeUInt32BE(bytes.length,5);wire.writeUInt16BE(compressed.length,9);
 createHash('sha256').update(bytes).digest().copy(wire,11);compressed.copy(wire,HEADER);return wire;
}
export function unavailableStaticMetadata(phase:Phase):Buffer {const b=Buffer.alloc(SLOTS[phase]);magic.copy(b);b[4]=255;return b;}
export function unpackStaticMetadata(input:Buffer,phase:Phase,dictionary=SCHEMA_DICTIONARY):string {
 assert.equal(input.length,SLOTS[phase]);assert(input.subarray(0,4).equals(magic));assert.equal(input[4],phases.indexOf(phase),'phase or unavailable');
 const size=input.readUInt32BE(5),length=input.readUInt16BE(9);assert(size<=MAX&&length>0&&length<=input.length-HEADER);assert(input.subarray(HEADER+length).every(x=>x===0));
 const bytes=inflateRawSync(input.subarray(HEADER,HEADER+length),{dictionary,maxOutputLength:MAX});
 assert.equal(bytes.length,size);assert(createHash('sha256').update(bytes).digest().equals(input.subarray(11,43)));
 const raw=bytes.toString();assert(Buffer.from(raw).equals(bytes));return raw;
}
export function runStaticControls(raw:string):void {
 const b=packStaticMetadata(raw,'peer-request');assert.equal(unpackStaticMetadata(b,'peer-request'),raw);
 assert.throws(()=>unpackStaticMetadata(b,'indirect-request'));
 assert.throws(()=>unpackStaticMetadata(b,'peer-request',Buffer.from('wrong dictionary')));
 const changed=Buffer.from(b);changed[11]^=1;assert.throws(()=>unpackStaticMetadata(changed,'peer-request'));
 assert.throws(()=>unpackStaticMetadata(b.subarray(1),'peer-request'));
 assert.throws(()=>unpackStaticMetadata(unavailableStaticMetadata('peer-request'),'peer-request'));
 assert.throws(()=>packStaticMetadata(randomBytes(4096).toString('base64'),'peer-request'));
}
