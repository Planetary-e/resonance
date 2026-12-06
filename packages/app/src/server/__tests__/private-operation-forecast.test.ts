import { expect, it } from 'vitest';
import { semanticCosts } from '@resonance/core';
import { installForecastTasks, PrivateOperationForecast, type ForecastTask } from './fixtures/private-operation-forecast.js';

it('retains task ancestry, schedule trigger and original result without recording arguments', async () => {
  const rows: ForecastTask[] = [];
  const target = {
    async run(_epoch: number, _scheduled: boolean, _manual: boolean) { return await this.receiveOffline('private-publication'); },
    async receiveOffline(_id: string) { await Promise.resolve(); return 17; },
  };
  const original=target.run;
  const installed=installForecastTasks(target,2,row=>rows.push(row));
  expect(await target.run(1,true,true)).toBe(17);
  expect(rows.map(row=>[row.method,row.parentSequence,row.outcome])).toEqual([
    ['run',null,undefined],['receiveOffline',1,undefined],['receiveOffline',1,'fulfilled'],['run',null,'fulfilled'],
  ]);
  expect(rows.every(row=>row.trigger==='manual')).toBe(true);
  expect(JSON.stringify(rows)).not.toContain('private-publication');
  installed.restore(); expect(target.run).toBe(original);
});

it('retains rejection identity and does not let a diagnostic emitter reject successful work', async () => {
  const error=new Error('private-error');
  const target={async receiveOffline(){throw error;},async run(){return 'ok';}};
  let errors=0;
  const installed=installForecastTasks(target,1,()=>{throw new Error('observer failed');},()=>{errors++;});
  await expect(target.receiveOffline()).rejects.toBe(error);
  await expect(target.run()).resolves.toBe('ok'); expect(errors).toBe(4); installed.restore();
});

it('keeps signed sizes separate from raw/envelope costs and preserves missing completion', () => {
  const forecast=new PrivateOperationForecast();
  const scope={sequence:3,incarnation:1,label:'offline-fetch',logicalScopeGroup:1,destinationGroup:2,parentTaskSequence:4};
  const task={sequence:4,incarnation:1,parentSequence:null,method:'receiveOffline',trigger:'scheduled' as const,startedAtMs:10};
  forecast.task('desktop-owner',task);
  const base={frameKind:'inner' as const,innerLayer:'signed-application' as const,observerRole:'desktop-client' as const,
    phase:'application-request' as const,direction:'local_only' as const,trafficClass:'background' as const,
    outcome:'sent' as const,frameBytes:0,costs:semanticCosts({raw:'{}',direction:'client_to_relay',plaintextBytes:300})};
  forecast.semantic('desktop-owner',base,scope);
  forecast.semantic('desktop-owner',{...base,frameKind:'raw',frameBytes:15000},scope);
  forecast.semantic('desktop-owner',{...base,innerLayer:'private-envelope'},scope);
  forecast.semantic('desktop-owner',{...base,direction:'local_only',costs:semanticCosts({raw:'{}',direction:'relay_to_client',plaintextBytes:8000})},scope);
  forecast.semantic('entry-owner',{...base,observerRole:'relay-inbound'},scope);
  const result=forecast.finish();
  expect(result.methods[0].signedRequest).toEqual({messages:1,bytes:300,maximumBytes:300,histogram:{300:1}});
  expect(result.methods[0].signedResponse.bytes).toBe(8000);
  expect(result.completeness).toMatchObject({missingTaskTerminals:1,missingMethodTerminals:1,missingParents:0});
  expect(result.qualifiedCoverage).toBe(false);
  expect(JSON.stringify(result)).not.toContain('frameDigest');
});

it('flags missing ancestry, duplicate task terminals and invalid byte measurements', () => {
  const forecast=new PrivateOperationForecast();
  const task={sequence:4,incarnation:1,parentSequence:1,method:'receiveOffline',trigger:'scheduled' as const,startedAtMs:10,finishedAtMs:11,outcome:'rejected' as const};
  forecast.task('desktop-owner',task); forecast.task('desktop-owner',task);
  forecast.semantic('desktop-owner',{frameKind:'inner',innerLayer:'signed-application',observerRole:'desktop-client',
    phase:'application-request',direction:'client_to_relay',trafficClass:'background',outcome:'sent',frameBytes:-1,
    costs:semanticCosts({raw:'{}',direction:'client_to_relay'})},{sequence:1,incarnation:1,label:'other'});
  expect(forecast.finish().completeness).toMatchObject({missingParents:1,missingTaskStarts:1,duplicateTaskTerminals:1,invalidMeasurements:1});
});

it('records a status caller joining existing full-run work without changing shared promise identity', async () => {
  const rows: ForecastTask[]=[];
  let release!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  const target={
    completion:undefined as Promise<void>|undefined,
    run(){return this.startMailboxPass();},
    processMailboxes(){return pending;},
    startMailboxPass(){return this.completion ??= this.processMailboxes();},
    refreshMailboxes(){return this.startMailboxPass();},
  };
  const installed=installForecastTasks(target,1,row=>rows.push({...row}));
  const full=target.run();const status=target.refreshMailboxes();
  expect(full).toBe(pending);expect(status).toBe(full);
  release();await full;await Promise.resolve();
  const tasks=rows.filter(row=>row.finishedAtMs!==undefined);
  const process=tasks.find(row=>row.method==='processMailboxes')!;
  const refresh=tasks.find(row=>row.method==='refreshMailboxes')!;
  expect(refresh.trigger).toBe('status');expect(refresh.awaitsTaskSequence).toBe(process.sequence);
  expect(process.trigger).toBe('direct-or-open');expect(process.parentSequence).not.toBe(refresh.sequence);
  installed.restore();
});
