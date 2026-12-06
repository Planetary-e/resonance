import { expect, it } from 'vitest';
import { FixedWindowOfferScheduler } from '../client-held-retry-capacity.js';
it('atomic heterogeneous reservation debits exact vector and cannot grant beyond any source',async()=>{
 const scheduler=new FixedWindowOfferScheduler({limit:60});const first=await scheduler.scheduleVector([{bucket:'E',weight:45},{bucket:'D',weight:6}]);
 expect(scheduler.snapshot().filter(r=>r.bucket==='E')).toHaveLength(45);expect(scheduler.snapshot().filter(r=>r.bucket==='D')).toHaveLength(6);first.complete();
 await expect(scheduler.scheduleVector([{bucket:'E',weight:61}])).rejects.toThrow('capacity');
 await expect(scheduler.scheduleVector([{bucket:'E',weight:1},{bucket:'E',weight:1}])).rejects.toThrow('capacity');
});
