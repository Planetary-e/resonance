/** Offline-only same-front paid-deposit plus independently funded receipt-watch representation. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseClientHeldFrameV1,OFFLINE_DEPOSIT_FRAME_TYPE,parseOfflineDiscoveryDepositV1,parseMessage,verifyMessage,publicKeyToDid } from '../packages/core/src/index.js';
export const watchHash=(raw:string|Uint8Array)=>createHash('sha256').update(raw).digest('hex');
const MAX=190*1024;
function text(b:Buffer){const s=b.toString('utf8');assert(Buffer.from(s).equals(b),'canonical UTF8');return s;}
export function packDepositWatch(originalFrame:string,grantBytes:string,coupon:string,ticketKey:Buffer):Buffer {
 assert(ticketKey.length===32);const parts=[Buffer.from(originalFrame),Buffer.from(grantBytes),Buffer.from(coupon)],header=Buffer.alloc(16);header.write('DWR1');parts.forEach((p,i)=>header.writeUInt32BE(p.length,4+i*4));const raw=Buffer.concat([header,...parts,ticketKey]);assert(raw.length<=MAX);return raw;
}
export function unpackDepositWatch(raw:Uint8Array,scope:{relayId:string;endpoint:string},now:number){
 const bytes=Buffer.from(raw);assert(bytes.length>=48&&bytes.length<=MAX&&bytes.subarray(0,4).toString()==='DWR1','unsupported bounded deposit-watch format');
 const lengths=[4,8,12].map(i=>bytes.readUInt32BE(i));assert(lengths.every(n=>n>0)&&16+lengths.reduce((a,b)=>a+b,0)+32===bytes.length,'exact lengths');let offset=16;
 const [originalFrame,grantBytes,coupon]=lengths.map(n=>{const value=text(bytes.subarray(offset,offset+n));offset+=n;return value;});const ticketKey=bytes.subarray(offset),frame=parseClientHeldFrameV1(originalFrame);
 assert(frame.type===OFFLINE_DEPOSIT_FRAME_TYPE&&frame.admission,'original paid deposit action');const deposit=parseOfflineDiscoveryDepositV1(frame.depositBytes),grant=parseMessage(grantBytes),p=grant.payload as Record<string,unknown>;
 assert(verifyMessage(grant)&&grant.type==='fixture-request-receipt-grant','sender-signed receipt grant');
 assert(grant.from===publicKeyToDid(Buffer.from(deposit.senderRequestKey,'base64')),'original sender role');
 assert(p&&typeof p==='object'&&Object.keys(p).sort().join('|')===['front','endpoint','generation','request','requestDigest','originalFrameDigest','originalExpiresAt','direction','route','emissions','couponHash','ticketKeyHash'].sort().join('|'),'exact grant fields');
 assert(p.front===scope.relayId&&p.endpoint===scope.endpoint&&p.generation===deposit.generationId&&p.request===deposit.requestId&&p.requestDigest===watchHash(frame.depositBytes)&&p.originalFrameDigest===watchHash(originalFrame),'exact operation and destination');
 assert(p.originalExpiresAt===deposit.expiresAt&&Number.isSafeInteger(now)&&now>=deposit.createdAt&&now<deposit.expiresAt,'original expiry');
 assert(p.direction==='receipt'&&p.emissions===16&&typeof p.route==='string'&&/^[A-Za-z0-9_-]{32}$/.test(p.route),'receipt scope');
 assert(p.couponHash===watchHash(coupon)&&p.ticketKeyHash===watchHash(ticketKey),'independent coupon and ticket key');
 return{originalFrame,frame,deposit,grantBytes,coupon,ticketKey:Buffer.from(ticketKey)};
}
