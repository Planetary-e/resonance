/** Negative and crash/replay controls for the ticket representation, independent of the batch benchmark. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureOriginBatches } from './dec026-feed-origin-batch.js';
import { deriveTicketKey, FixtureTicketIndex, FixtureTicketJournal, TICKET_LIMIT, wakeTicket } from './dec026-feed-tickets.js';
const dir=mkdtempSync(join(tmpdir(),'resonance-wake-tickets-')),checks:string[]=[];
function check(test:unknown,label:string) {assert(test,label);checks.push(label);}
try {
  for(const width of [2,4]) {
    const codec=fixtureOriginBatches(width),payload=randomBytes(width*64),raw=codec.encode(0,7,payload);
    check(raw.length===width*64+80 && codec.decode(0,7,raw).equals(payload),'complete signed origin record roundtrips at width '+width);
    const changed=Buffer.from(raw);changed[16]^=1;
    for(const invalid of [()=>codec.decode(1,7,raw),()=>codec.decode(0,6,raw),()=>codec.decode(0,7,changed),
      ()=>fixtureOriginBatches(width).decode(0,7,raw)]) assert.throws(invalid);
    checks.push('wrong origin, cursor, ciphertext and epoch rejected at width '+width);
  }
  const seed=randomBytes(32);
  const a=deriveTicketKey(seed,'front-a','generation-1','inbox','route-a',100);
  const variants=[
    deriveTicketKey(seed,'front-b','generation-1','inbox','route-a',100),
    deriveTicketKey(seed,'front-a','generation-2','inbox','route-a',100),
    deriveTicketKey(seed,'front-a','generation-1','receipt','route-a',100),
    deriveTicketKey(seed,'front-a','generation-1','inbox','route-b',100),
    deriveTicketKey(seed,'front-a','generation-1','inbox','route-a',101),
  ];
  check(variants.every(key=>!wakeTicket(key,1).equals(wakeTicket(a,1))),'changing front, generation, direction, route or expiry changes the ticket namespace');
  const path=join(dir,'owner'),emitterPath=join(dir,'relay');
  let ledger=new FixtureTicketJournal(path),cache=new FixtureTicketIndex<string>(),live=true;
  const register=()=>cache.register(0,a,'scope-a',()=>live,ledger.state('scope-a').last);
  register();
  cache.register(0,variants[3],'another-scope',()=>true);
  check(cache.eligible(0,wakeTicket(variants[3],1))?.scope==='another-scope','two independent grants on the same front remain distinct');
  check(!cache.eligible(1,wakeTicket(a,1)) && !cache.eligible(0,randomBytes(32)) && !cache.eligible(0,Buffer.alloc(64)),
    'cross-front copying, padding and incorrect length fail before data admission');
  let emitter=new FixtureTicketJournal(emitterPath);
  const emit=()=>{
    const ordinal=emitter.state('scope-a').last+1;
    if(ordinal>TICKET_LIMIT) return;
    assert(emitter.claim('scope-a',ordinal)); // Persist spend before publication.
    return wakeTicket(a,ordinal);
  };
  const lost=emit()!;
  emitter=new FixtureTicketJournal(emitterPath);
  const retried=emit()!;
  check(!lost.equals(retried),'reopened relay allocates a fresh ticket after loss');
  const hit=cache.eligible(0,retried)!;
  check(hit.ordinal===2 && ledger.claim(hit.scope,hit.ordinal),'newer ticket after silent loss leaves a durable reconciliation obligation');
  // Simulated process loss after journal rename and before data retrieval.
  ledger=new FixtureTicketJournal(path); cache=new FixtureTicketIndex();const retire=register();
  check(ledger.state('scope-a').pending && !cache.eligible(0,lost) && !cache.eligible(0,retried),
    'reopen preserves pending work and rejects both delayed and duplicate ordinals');
  ledger.completed('scope-a',2);
  check(!new FixtureTicketJournal(path).state('scope-a').pending,'completed reconciliation clears only the handled obligation');
  live=false;
  check(!cache.eligible(0,wakeTicket(a,3)),'revoked or expired scope cannot act on a genuine unused ticket');
  live=true; retire();
  check(!cache.eligible(0,wakeTicket(a,3)),'retiring a grant removes its outstanding tickets');
  for(let i=3;i<=TICKET_LIMIT;i++) assert(emit());
  check(!emit() && new FixtureTicketJournal(emitterPath).state('scope-a').last===16,
    'relay exhaustion retains the original sixteen-emission limit across reopen');
  console.log(JSON.stringify({kind:'fixture-only-wake-ticket-guards',qualified:false,checks,
    limits:'Single-writer atomic-rename journal in this control. Process-state reopen only. No power-loss, multi-process, real grant issuance or privacy qualification.'},null,2));
} finally {rmSync(dir,{recursive:true,force:true});}
