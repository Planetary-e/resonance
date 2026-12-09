import { afterEach, expect, it, vi } from 'vitest';
import { AdmissionCapacityHolds } from '../admission-capacity-holds.js';
const context = { relayUrl: 'ws://127.0.0.1:20000/', action: 'mailbox-deposit' as const, requestBinding: 'exact-original-binding' };
afterEach(() => vi.useRealTimers());
it('protects separate reply slots and atomically excludes competing fresh work', () => {
 let free=3; const pool=new AdmissionCapacityHolds(()=>free,()=>100);
 const a=pool.acquire(200,1),b=pool.acquire(200,1);
 expect(()=>pool.acquire(200,1)).toThrow('budget unavailable');
 pool.fresh({...context,action:'mailbox-fetch'},()=>{free--;});
 expect(()=>pool.fresh({...context,action:'mailbox-fetch'},()=>{free--;})).toThrow('budget unavailable');
 a.withAllocation(context,()=>pool.fresh(context,()=>{free--;}));
 expect(a.funded()).toBe(true);expect(a.active()).toBe(false);expect(free).toBe(1);
 b.withAllocation(context,()=>pool.fresh(context,()=>{free--;}));expect(free).toBe(0);
 expect(pool.snapshot()).toMatchObject({enabled:true,attempted:3,acquired:2,funded:2,released:0,active:0,invalidated:false});
});
it('a different destination, action or exact binding cannot claim protected capacity',()=>{
 let free=1;const pool=new AdmissionCapacityHolds(()=>free,()=>100),hold=pool.acquire(200,0);
 for(const changed of [{...context,relayUrl:'ws://127.0.0.1:20001/'},{...context,action:'mailbox-fetch' as const},{...context,requestBinding:'different'}])
  expect(()=>hold.withAllocation(context,()=>pool.fresh(changed,()=>{free--;}))).toThrow('budget unavailable');
 expect(free).toBe(1);expect(hold.active()).toBe(true);
});
it('does not lend the claimed lease to an independently concurrent promise',async()=>{
 let free=1,release!:()=>void;const pool=new AdmissionCapacityHolds(()=>free,()=>100),hold=pool.acquire(200,0);
 const pending=hold.withAllocation(context,async()=>{await new Promise<void>(resolve=>{release=resolve;});pool.fresh(context,()=>{free--;});});
 expect(()=>pool.fresh(context,()=>{free--;})).toThrow('budget unavailable');release();await pending;expect(free).toBe(0);
});
it('releases on expiry, refuses stale claim, and never resets an expired monotonic lease',async()=>{
 vi.useFakeTimers({toFake:['performance','setTimeout','clearTimeout']});let now=100;let free=1;
 const pool=new AdmissionCapacityHolds(()=>free,()=>now),hold=pool.acquire(200,0);now=0;
 await vi.advanceTimersByTimeAsync(100);expect(hold.active()).toBe(false);
 expect(()=>hold.extendTo(500)).toThrow('budget unavailable');
 expect(()=>hold.withAllocation(context,()=>pool.fresh(context,()=>{free--;}))).toThrow('budget unavailable');
 pool.fresh(context,()=>{free--;});expect(free).toBe(0);
});
it('permits one durable transfer, releases explicitly, and closes all late claims',()=>{
 let free=2,now=100;const pool=new AdmissionCapacityHolds(()=>free,()=>now),hold=pool.acquire(150,1);
 hold.extendTo(300);expect(()=>hold.extendTo(400)).toThrow('budget unavailable');now=200;expect(hold.active()).toBe(true);
 hold.release();expect(hold.active()).toBe(false);const next=pool.acquire(300,1);pool.close();
 expect(()=>next.withAllocation(context,()=>pool.fresh(context,()=>{free--;}))).toThrow('budget unavailable');
});
it('fails closed across a profile/policy generation switch, without transferring a held slot',()=>{
 let generation='first',free=2;const pool=new AdmissionCapacityHolds(()=>free,()=>100,()=>generation),hold=pool.acquire(200,1);
 generation='second';expect(hold.active()).toBe(false);
 expect(()=>hold.withAllocation(context,()=>pool.fresh(context,()=>{free--;}))).toThrow('budget unavailable');
 expect(()=>pool.acquire(200,1)).toThrow('budget unavailable');expect(()=>pool.fresh(context,()=>{free--;})).toThrow('budget unavailable');expect(free).toBe(2);
});
it('retains the hold on a failed allocation and consumes it if the durable reservation precedes an error',()=>{
 let free=1;const pool=new AdmissionCapacityHolds(()=>free,()=>100),hold=pool.acquire(200,0);
 expect(()=>hold.withAllocation(context,()=>pool.fresh(context,()=>{throw Error('before write');}))).toThrow('before write');expect(hold.active()).toBe(true);
 expect(()=>hold.withAllocation(context,()=>pool.fresh(context,()=>{free--;throw Error('after write');}))).toThrow('after write');expect(hold.active()).toBe(false);expect(hold.funded()).toBe(true);
});
