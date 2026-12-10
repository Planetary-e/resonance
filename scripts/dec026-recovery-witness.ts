/** Fixture-only write-ahead witness, separate from the original mailbox journal/compaction path. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openSync, statSync, fstatSync, readSync, writeFileSync, closeSync, existsSync, fsyncSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { serializeOfflineDiscoveryDepositV1, serializeOfflineDiscoveryAckV1 } from '../packages/core/src/index.js';
import type { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
const sha=(raw:Buffer|string)=>createHash('sha256').update(raw).digest('hex');
export const RECOVERY_MAX_JOURNAL_BYTES=16*1024*1024;
export function readRecoveryBounded(path:string,maximum:number,missingEmpty=false):Buffer {
  if(missingEmpty&&!existsSync(path))return Buffer.alloc(0);
  const candidate=statSync(path);assert(candidate.isFile()&&candidate.size<=maximum,'bounded regular file before open');
  const fd=openSync(path,'r');try{const before=fstatSync(fd);assert(before.dev===candidate.dev&&before.ino===candidate.ino,'source replaced before open');assert(before.isFile()&&before.size<=maximum,'bounded regular file before allocation');
    const raw=Buffer.alloc(before.size);let offset=0;while(offset<raw.length){const count=readSync(fd,raw,offset,raw.length-offset,offset);assert(count>0,'short source');offset+=count;}
    const after=fstatSync(fd);assert(after.size===before.size&&after.mtimeMs===before.mtimeMs,'source changed while reading');return raw;
  }finally{closeSync(fd);}
}
type Pending={kind:'deposit'|'ack';digest:string;beforeCursor:number};
export type RecoveryWitnessState={version:1;journalBytes:number;journalHash:string;cursor:number;pending:Pending|null;poisoned:boolean;
  writes:number;writtenBytes:number;fileFlushes:number;directoryFlushes:number};
export function readRecoveryWitness(path:string):RecoveryWitnessState {
  const value=JSON.parse(readRecoveryBounded(path,65536).toString()) as RecoveryWitnessState;
  assert(value.version===1&&Number.isSafeInteger(value.journalBytes)&&value.journalBytes>=0&&value.journalBytes<=RECOVERY_MAX_JOURNAL_BYTES&&/^[a-f0-9]{64}$/.test(value.journalHash)&&Number.isSafeInteger(value.cursor)&&value.cursor>=0&&typeof value.poisoned==='boolean'&&Number.isSafeInteger(value.writes)&&Number.isSafeInteger(value.writtenBytes));return value;
}
function sourceEnd(store:MailboxGenerationStore){let cursor=0;for(let i=0;i<2048;i++){const page=store.syncEvents(cursor,8);if(!page.events.length)return cursor;assert(page.nextCursor>cursor);cursor=page.nextCursor;}throw new Error('witness source scan bound');}
export function openRecoveryWitness(options:{path:string;journalPath:string;store:MailboxGenerationStore;mode:'create-new'|'open-existing'}) {
  mkdirSync(dirname(options.path),{recursive:true});
  function write(state:RecoveryWitnessState){const previousBytes=state.writtenBytes;state={...state,writes:state.writes+1,fileFlushes:state.fileFlushes+1,directoryFlushes:state.directoryFlushes+1};let raw=Buffer.alloc(0);
    for(let i=0;i<8;i++){raw=Buffer.from(JSON.stringify(state));const expected=previousBytes+raw.length;if(state.writtenBytes===expected)break;state.writtenBytes=expected;}
    raw=Buffer.from(JSON.stringify(state));assert(state.writtenBytes===previousBytes+raw.length);const fd=openSync(options.path+'.tmp','w',0o600);try{writeFileSync(fd,raw);fsyncSync(fd);}finally{closeSync(fd);}renameSync(options.path+'.tmp',options.path);
    const directory=openSync(dirname(options.path),'r');try{fsyncSync(directory);}finally{closeSync(directory);}return state;
  }
  if(options.mode==='create-new'){assert(!existsSync(options.path));const source=readRecoveryBounded(options.journalPath,RECOVERY_MAX_JOURNAL_BYTES,true);
    write({version:1,journalBytes:source.length,journalHash:sha(source),cursor:sourceEnd(options.store),pending:null,poisoned:false,writes:0,writtenBytes:0,fileFlushes:0,directoryFlushes:0});
  }else assert(existsSync(options.path));
  const read=()=>readRecoveryWitness(options.path);
  const source=()=>readRecoveryBounded(options.journalPath,RECOVERY_MAX_JOURNAL_BYTES,true);
  function begin(kind:Pending['kind'],raw:string){const old=read(),bytes=source();assert(!old.pending&&!old.poisoned&&old.journalBytes===bytes.length&&old.journalHash===sha(bytes),'witness must match before mutation');
    write({...old,pending:{kind,digest:sha(raw),beforeCursor:old.cursor}});
  }
  function complete(){const old=read();assert(old.pending);const bytes=source();write({...old,journalBytes:bytes.length,journalHash:sha(bytes),cursor:sourceEnd(options.store),pending:null});}
  return{begin,complete,read,
    run<T>(kind:Pending['kind'],raw:string,mutate:()=>T):T{begin(kind,raw);const result=mutate();complete();return result;},
    recoverPending(){const old=read();if(!old.pending)return !old.poisoned;const bytes=source();
      let found=false,cursor=old.pending.beforeCursor;
      if(bytes.length>=old.journalBytes&&sha(bytes.subarray(0,old.journalBytes))===old.journalHash){
        for(let i=0;i<2048;i++){const next=options.store.syncEvents(cursor,1);if(!next.events.length)break;assert(next.nextCursor>cursor);cursor=next.nextCursor;const event=next.events[0];
          const raw=event.kind==='deposit'?serializeOfflineDiscoveryDepositV1(event.deposit):event.kind==='ack'?serializeOfflineDiscoveryAckV1(event.ack):'';
          if((event.kind==='deposit'?'deposit':event.kind==='ack'?'ack':'other')===old.pending.kind&&sha(raw)===old.pending.digest){found=true;break;}}
      }
      if(found){complete();return true;}write({...old,poisoned:true});return false;
    },
    stats:()=>{const {writes,writtenBytes,fileFlushes,directoryFlushes}=read();return{writes,writtenBytes,fileFlushes,directoryFlushes};},
  };
}
