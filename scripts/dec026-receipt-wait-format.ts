/** Offline-only format candidate. Sender intent is not operator permission to hold resources. */
import { createHash } from 'node:crypto';
import { sign, verify, parseClientHeldFrameV1, OFFLINE_ACK_FETCH_FRAME_TYPE } from '../packages/core/src/index.js';
export const TYPE = 'evaluation-signed-receipt-wait-v1';
const DOMAIN = 'resonance:evaluation:signed-receipt-wait:v1\0';
const hash = (s:string) => createHash('sha256').update(s).digest('hex');
export type Scope = { relayId:string; endpoint:string };
type Intent = { version:1; kind:typeof TYPE; queryDigest:string; frameDigest:string; destinationRelayId:string; destinationEndpoint:string; expiresAt:number };
function keys(value:unknown, expected:string[]): asserts value is Record<string,any> {
 if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join('|') !== expected.sort().join('|')) throw new Error('Invalid exact fields');
}
function bytes(value:unknown):Buffer {
 if (typeof value !== 'string') throw new Error('Invalid base64');
 const b=Buffer.from(value,'base64');if(b.toString('base64')!==value)throw new Error('Invalid canonical base64');return b;
}
function original(raw:string) {
 const frame=parseClientHeldFrameV1(raw);
 if(frame.type!==OFFLINE_ACK_FETCH_FRAME_TYPE || !frame.admission)throw new Error('Expected paid original ACK query');
 return frame;
}
function canonical(i:Intent):Buffer { return Buffer.from(DOMAIN+JSON.stringify({version:i.version,kind:i.kind,queryDigest:i.queryDigest,frameDigest:i.frameDigest,destinationRelayId:i.destinationRelayId,destinationEndpoint:i.destinationEndpoint,expiresAt:i.expiresAt})); }
export function encodeReceiptWait(raw:string,scope:Scope,secretKey:Uint8Array):string {
 const frame=original(raw),intent:Intent={version:1,kind:TYPE,queryDigest:hash(JSON.stringify(frame.request)),frameDigest:hash(raw),destinationRelayId:scope.relayId,destinationEndpoint:scope.endpoint,expiresAt:frame.request.expiresAt};
 return JSON.stringify({type:TYPE,original:Buffer.from(raw).toString('base64'),intent,signature:Buffer.from(sign(canonical(intent),secretKey)).toString('base64')});
}
export function decodeReceiptWait(raw:string,scope:Scope,now:number) {
 if(Buffer.byteLength(raw)>190*1024)throw new Error('Format too large');
 const value:unknown=JSON.parse(raw);keys(value,['type','original','intent','signature']);
 if(value.type!==TYPE)throw new Error('Wrong format');
 keys(value.intent,['version','kind','queryDigest','frameDigest','destinationRelayId','destinationEndpoint','expiresAt']);
 const i=value.intent as Intent,b=bytes(value.original),text=b.toString('utf8');
 if(!Buffer.from(text).equals(b))throw new Error('Invalid UTF8');
 const frame=original(text),q=frame.request;
 if(i.version!==1||i.kind!==TYPE||i.destinationRelayId!==scope.relayId||i.destinationEndpoint!==scope.endpoint||i.expiresAt!==q.expiresAt||!Number.isFinite(now)||now<q.createdAt||now>=q.expiresAt||q.expiresAt-q.createdAt>10000||i.queryDigest!==hash(JSON.stringify(q))||i.frameDigest!==hash(text))throw new Error('Binding, scope or expiry mismatch');
 const signature=bytes(value.signature);if(signature.length!==64||!verify(canonical(i),signature,bytes(q.senderRequestKey)))throw new Error('Invalid sender intent');
 return {originalBytes:text,frame,expiresAt:q.expiresAt};
}
