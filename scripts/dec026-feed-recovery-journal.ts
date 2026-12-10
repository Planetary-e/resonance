/** Fixture-only durable shared-feed producer. New feed authority, never a product subscription. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
 createMessage, parseMessage, serializeMessage, verifyMessage, secretboxEncrypt, secretboxDecrypt,
 serializeOfflineDiscoveryDepositV1, type Identity,
} from '../packages/core/src/index.js';
import { openEncryptedLocalState } from '../packages/core/src/local-encrypted-state.js';
import type { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';

export const CELL_BYTES=64, FRONT_COUNT=5, RETAINED_PAGES=2;
export type Scope={key:Uint8Array; expiresAt:number; active:()=>boolean};
export type Front={store:MailboxGenerationStore; scope:Scope; mailboxId:string};
export type Page={epoch:number; slots:number; cells:string[]};
type State={version:1; cursors:number[]; emissions:number[]; pages:string[]; head:number};
const exact=(v:object,keys:string[])=>Object.keys(v).sort().join(',')===keys.sort().join(',');
const natural=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0;
export function readPage(raw:string,signer:string,slots:number):Page{
 const m=parseMessage(raw),p=m.payload as Page;
 assert(verifyMessage(m)&&m.from===signer&&m.type==='fixture-durable-common-feed-v1');
 assert(p&&exact(p,['epoch','slots','cells'])&&natural(p.epoch)&&p.epoch>0&&p.slots===slots);
 assert(Array.isArray(p.cells)&&p.cells.length===FRONT_COUNT*slots&&p.cells.every(c=>typeof c==='string'&&Buffer.from(c,'base64url').length===CELL_BYTES&&Buffer.from(c,'base64url').toString('base64url')===c));
 return p;
}
export function openCell(cell:string,scope:Scope):number|null{
 const b=Buffer.from(cell,'base64url');if(b.length!==CELL_BYTES)return null;
 const clear=secretboxDecrypt(b.subarray(24),b.subarray(0,24),scope.key);
 if(!clear||clear.length!==24)return null;
 const sequence=Buffer.from(clear).readUInt32BE();return sequence>0?sequence:null;
}
/** Each encrypted snapshot atomically retains pages AND their private mailbox-source checkpoints.
 * Crash after a deposit and before publish resumes from the actual mailbox journal. There is no
 * separate transient signal queue. Bounded syncEvents(1) gives the actual event sequence. */
export function openFeed(path:string,key:Uint8Array,identity:Identity,slots:2|4,fronts:Front[],mode:'create-new'|'open-existing'){
 assert(fronts.length===FRONT_COUNT);
 function valid(v:unknown):v is State{
  try{
   const s=v as State;
   if(!s||!exact(s,['version','cursors','emissions','pages','head'])||s.version!==1||!natural(s.head)
    ||!Array.isArray(s.cursors)||s.cursors.length!==5||!s.cursors.every(natural)
    ||!Array.isArray(s.emissions)||s.emissions.length!==5||!s.emissions.every(n=>natural(n)&&n<=16)
    ||!Array.isArray(s.pages)||s.pages.length>RETAINED_PAGES)return false;
   if(s.pages.length!==Math.min(s.head,RETAINED_PAGES))return false;
   return s.pages.every((raw,i)=>readPage(raw,identity.did,slots).epoch===s.head-s.pages.length+i+1);
  }catch{return false;}
 }
 const snapshot=openEncryptedLocalState<State>({path,key,domain:'fixture:dec026:durable-common-feed:v1',maxBytes:131072,mode,
  initial:{version:1,cursors:[0,0,0,0,0],emissions:[0,0,0,0,0],pages:[],head:0},validate:valid});
 let sourceChecks=0,appendedCells=0;
 return {
  head:()=>snapshot.read().head,
  checkpoints:()=>[...snapshot.read().cursors],
  stats:()=>({sourceChecks,appendedCells}),
  publish(now:number){
   const old=snapshot.read(),cursors=[...old.cursors],emissions=[...old.emissions],cells:string[]=[];
   for(let f=0;f<5;f++){
    const front=fronts[f];let used=0;
    for(let walked=0;walked<128;walked++){
     const next=front.store.syncEvents(cursors[f],1);sourceChecks++;
     if(!next.events.length)break;
     assert(next.events.length===1&&next.nextCursor>cursors[f]&&next.nextCursor<=0xffffffff);
     const event=next.events[0];
     const pending=event.kind==='deposit'&&front.store.fetch(front.mailboxId,now).includes(serializeOfflineDiscoveryDepositV1(event.deposit));
     const eligible=front.scope.active()&&now<front.scope.expiresAt;
     // Never pass a still-pending, eligible deposit just because this fixed page is full.
     if(pending&&eligible){
      if(used===slots||emissions[f]===16)break;
      const clear=randomBytes(24);clear.writeUInt32BE(next.nextCursor);
      const sealed=secretboxEncrypt(clear,front.scope.key),cell=Buffer.concat([sealed.nonce,sealed.ciphertext]);
      assert(cell.length===CELL_BYTES);cells.push(cell.toString('base64url'));used++;emissions[f]++;appendedCells++;
     }
     cursors[f]=next.nextCursor;
    }
    while(used++<slots)cells.push(randomBytes(CELL_BYTES).toString('base64url'));
   }
   // Random order prevents the clear slot position from exposing the private front mapping.
   for(let i=cells.length-1;i>0;i--){const j=randomBytes(4).readUInt32BE()%(i+1);[cells[i],cells[j]]=[cells[j],cells[i]];}
   const raw=serializeMessage(createMessage('fixture-durable-common-feed-v1',{epoch:old.head+1,slots,cells},identity));
   const state:State={version:1,cursors,emissions,pages:[...old.pages,raw].slice(-RETAINED_PAGES),head:old.head+1};
   snapshot.write(state);return raw; // Original helper flushes atomic replace before signal escapes.
  },
  replay(after:number){
   const s=snapshot.read();
   if(!natural(after)||after>s.head||after<s.head-s.pages.length)return {gap:true,head:s.head,pages:[] as string[]};
   return {gap:false,head:s.head,pages:s.pages.filter(raw=>readPage(raw,identity.did,slots).epoch>after)};
  },
  close:()=>snapshot.close(),
 };
}
