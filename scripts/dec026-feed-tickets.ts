/** Candidate representation for a payload-free wake under an already-authorized front/generation grant. */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export const TICKET_LIMIT = 16;
export function deriveTicketKey(secret:Buffer, front:string, generation:string, direction:string, route:string, expiry:number) {
  assert(secret.length===32);
  return createHmac('sha256',secret).update(JSON.stringify(['fixture-wake-grant-v1',front,generation,direction,route,expiry])).digest();
}
export function wakeTicket(grantKey: Buffer, ordinal: number): Buffer {
  assert(grantKey.length===32 && Number.isSafeInteger(ordinal) && ordinal>=1 && ordinal<=TICKET_LIMIT);
  // A new independent random key per direction, front, generation and grant.
  return createHmac('sha256',grantKey).update('resonance:fixture:feed-wake:v1\0','ascii').update(Buffer.from([ordinal])).digest();
}
type Grant<T> = {scope:T; tokens:string[]; active:()=>boolean; ordinalFloor:number};
type Entry<T> = {grant:Grant<T>; ordinal:number};

export class FixtureTicketIndex<T> {
  private entries = new Map<string,Entry<T>>();
  register(front:number,key:Buffer,scope:T,active:()=>boolean,ordinalFloor=0) {
    assert(Number.isSafeInteger(ordinalFloor) && ordinalFloor>=0 && ordinalFloor<=TICKET_LIMIT);
    const grant:Grant<T>={scope,tokens:[],active,ordinalFloor};
    for(let i=ordinalFloor+1;i<=TICKET_LIMIT;i++) {
      const token=front+'/'+wakeTicket(key,i).toString('hex');
      assert(!this.entries.has(token),'overlapping live grant tickets');
      grant.tokens.push(token);
      this.entries.set(token,{grant,ordinal:i});
    }
    return ()=>{ for(const token of grant.tokens) this.entries.delete(token); };
  }
  eligible(front:number,token:Buffer) {
    if(token.length!==32) return;
    const entry=this.entries.get(front+'/'+token.toString('hex'));
    if(!entry || entry.ordinal<=entry.grant.ordinalFloor || !entry.grant.active()) return;
    return {scope:entry.grant.scope,ordinal:entry.ordinal,
      // Caller first persists (grant,ordinal) with a pending, scoped reconcile
      // obligation. Receipt of a ticket alone never commits a mailbox read/ACK.
      consume:()=>{entry.grant.ordinalFloor=Math.max(entry.grant.ordinalFloor,entry.ordinal);}};
  }
}

type Progress={last:number; pending:boolean};
export class FixtureTicketJournal {
  private rows:Record<string,Progress>;
  constructor(private readonly path:string) {
    this.rows=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):{};
  }
  state(scope:string):Progress { return this.rows[scope]??{last:0,pending:false}; }
  private persist(scope:string,row:Progress) {
    const next={...this.rows,[scope]:row};
    writeFileSync(this.path+'.tmp',JSON.stringify(next),{mode:0o600});
    renameSync(this.path+'.tmp',this.path);
    this.rows=next;
  }
  claim(scope:string,ordinal:number) {
    assert(Number.isSafeInteger(ordinal) && ordinal>0 && ordinal<=TICKET_LIMIT);
    if(ordinal<=this.state(scope).last) return false;
    this.persist(scope,{last:ordinal,pending:true});
    return true;
  }
  completed(scope:string,ordinal:number) {
    if(this.state(scope).last===ordinal) this.persist(scope,{last:ordinal,pending:false});
  }
}
