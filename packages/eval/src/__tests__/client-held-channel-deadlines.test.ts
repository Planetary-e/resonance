import { createServer } from 'node:http';
import { once } from 'node:events';
import { integratedHttpSignal } from '../client-held-integrated-fixtures.js';
import { afterEach, expect, it, vi } from 'vitest';
import { createIntegratedClientHeldChannel, createVisibleIntegratedClientHeldChannel, waitForIntegratedApi, exchangeIntegratedContent } from '../client-held-integrated-fixtures.js';
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers();});
function clock(start=0){let now=start;vi.spyOn(Date,'now').mockImplementation(()=>now);return{set:(value:number)=>{now=value;},get:()=>now};}
it('does not dispatch an API poll whose supplied deadline already elapsed',async()=>{
 clock(100);const operation=vi.fn(async()=>true);
 await expect(waitForIntegratedApi(operation,Boolean,100)).rejects.toThrow('timed out');expect(operation).not.toHaveBeenCalled();
});
it('rejects a true response completing at the deadline and does not evaluate it as success',async()=>{
 const time=clock();let release!:(value:boolean)=>void;const held=new Promise<boolean>(resolve=>{release=resolve;});const predicate=vi.fn(Boolean);
 const wait=waitForIntegratedApi(()=>held,predicate,100);time.set(100);release(true);
 await expect(wait).rejects.toThrow('timed out');expect(predicate).not.toHaveBeenCalled();
});
it('does not POST a channel when the match response exhausted the owner deadline',async()=>{
 const time=clock(),calls:string[]=[];const owner={async api(path:string){calls.push(path);time.set(100);return{status:200,body:[{id:'m',clientHeld:true}]};}};
 await expect(createIntegratedClientHeldChannel(owner,'m',100)).rejects.toThrow('timed out');expect(calls).toEqual(['/api/matches']);
});
it('rejects a channel POST that completes after its supplied owner deadline',async()=>{
 const time=clock(),calls:string[]=[];const owner={async api(path:string){calls.push(path);if(path==='/api/matches')return{status:200,body:[{id:'m',clientHeld:true}]};time.set(101);return{status:200,body:{channelId:'c'}};}};
 await expect(createIntegratedClientHeldChannel(owner,'m',100)).rejects.toThrow('timed out');expect(calls).toEqual(['/api/matches','/api/channels']);
});
it('does not dispatch the sender when its concurrent recipient call exhausted the deadline',async()=>{
 const time=clock(),send=vi.fn(async()=>({status:200,body:{requestId:'new'}}));
 const requester={api:send,request:async()=>({requests:[]})};const owner={api:async()=>{time.set(100);return{status:200,body:[]};},request:requester.request};
 await expect(exchangeIntegratedContent(requester,owner,'c','text',100,()=>{})).rejects.toThrow();expect(send).not.toHaveBeenCalled();
});

it('does not POST when tracing between matched visibility and POST exhausts the same window',async()=>{
 const time=clock(),calls:string[]=[];const owner={async api(path:string){calls.push(path);return{status:200,body:[{id:'m',clientHeld:true}]};}};
 await expect(createIntegratedClientHeldChannel(owner,'m',100,phase=>{if(phase==='owner-channel-post')time.set(100);})).rejects.toThrow('timed out');
 expect(calls).toEqual(['/api/matches']);
});
it('caps a poll sleep at the supplied deadline without dispatching another API operation',async()=>{
 vi.useFakeTimers();vi.setSystemTime(0);const operation=vi.fn(async()=>false);
 const wait=expect(waitForIntegratedApi(operation,Boolean,50,100)).rejects.toThrow('timed out');
 await vi.advanceTimersByTimeAsync(49);expect(operation).toHaveBeenCalledTimes(1);await vi.advanceTimersByTimeAsync(1);await wait;expect(operation).toHaveBeenCalledTimes(1);
});
it('preserves and reports the original two sequential ten-second setup windows',async()=>{
 const time=clock(),windows:any[]=[];const owner={async api(path:string){time.set(time.get()+4000);return path==='/api/matches'?{status:200,body:[{id:'m',clientHeld:true}]}:{status:200,body:{channelId:'c'}};}};
 const requester={async api(){time.set(time.get()+8000);return{status:200,body:[{id:'c',clientHeld:true}]};}};
 await expect(createVisibleIntegratedClientHeldChannel(owner,requester,'m',undefined,row=>windows.push(row))).resolves.toMatchObject({body:{channelId:'c'}});
 expect(time.get()).toBe(16000);expect(windows.map(({phase,budgetMs,completed})=>({phase,budgetMs,completed}))).toEqual([
  {phase:'owner-match-and-channel',budgetMs:10000,completed:true},{phase:'requester-channel-visible',budgetMs:10000,completed:true},
 ]);
});
it('rejects late requester visibility in its own original window and reports both setup phases',async()=>{
 const time=clock(),windows:any[]=[];const owner={async api(path:string){time.set(time.get()+4000);return path==='/api/matches'?{status:200,body:[{id:'m',clientHeld:true}]}:{status:200,body:{channelId:'c'}};}};
 const requester={async api(){time.set(time.get()+10000);return{status:200,body:[{id:'c',clientHeld:true}]};}};
 await expect(createVisibleIntegratedClientHeldChannel(owner,requester,'m',undefined,row=>windows.push(row))).rejects.toThrow('timed out');
 expect(windows.map(row=>[row.phase,row.completed])).toEqual([['owner-match-and-channel',true],['requester-channel-visible',false]]);
});
it('does not start a recovery GET when the recovery trace consumes the remaining exchange budget',async()=>{
 const time=clock();let posted=false,release!:()=>void;const receive=new Promise<void>(resolve=>{release=resolve;});const recovery=vi.fn();
 const outbound={requestId:'new',channelId:'c',direction:'outbound'};
 const requester={async request(){return{requests:posted?[outbound]:[]};},async api(_path:string,body?:unknown){if(!body){recovery();return{status:200,body:[]};}posted=true;release();return{status:503,body:{}};}};
 const owner={async request(){return{grants:[]};},async api(){await receive;return{status:200,body:[{...outbound,direction:'inbound'}]};}};
 await expect(exchangeIntegratedContent(requester,owner,'c','text',100,phase=>{if(phase==='request-recovery-and-owner-receive')time.set(100);})).rejects.toThrow();
 expect(recovery).not.toHaveBeenCalled();expect(posted).toBe(true);
});

it('retains the actual late HTTP200 channel outcome while refusing setup success',async()=>{
 const time=clock(),windows:any[]=[];const requester={api:vi.fn()};const owner={async api(path:string){if(path==='/api/matches')return{status:200,body:[{id:'m',clientHeld:true}]};time.set(10000);return{status:200,body:{channelId:'created-late'}};}};
 await expect(createVisibleIntegratedClientHeldChannel(owner,requester,'m',undefined,row=>windows.push(row))).rejects.toThrow('timed out');
 expect(windows).toMatchObject([{phase:'owner-match-and-channel',completed:false,apiCalls:2,lastApiStatus:200,lastResponseAfterDeadline:true}]);expect(requester.api).not.toHaveBeenCalled();
});

it('aborts a pending HTTP response within the shared deadline without allowing a late success', async () => {
  const server = createServer();
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Expected TCP address');
  const arrived = once(server, 'request');
  const deadline = Date.now() + 350;
  try {
    const response = fetch(`http://127.0.0.1:${address.port}`, { signal: integratedHttpSignal(undefined, deadline) });
    const timedOut = expect(response).rejects.toMatchObject({ name: 'TimeoutError' });
    await arrived;
    await timedOut;
    expect(() => integratedHttpSignal(undefined, deadline)).toThrow('private_operation_deadline');
    const lifetime = new AbortController();
    const stopped = integratedHttpSignal(lifetime.signal, Date.now() + 10_000);
    lifetime.abort(Error('run stopped'));
    expect(() => stopped.throwIfAborted()).toThrow('run stopped');
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it('passes the absolute owner and requester setup deadlines into every HTTP dispatch', async () => {
  const time = clock(100);
  const observed: Array<[string, number | undefined]> = [];
  const owner = { async api(path: string, _body?: unknown, deadline?: number) {
    observed.push([path, deadline]);
    time.set(time.get() + 250);
    return path === '/api/matches'
      ? { status: 200, body: [{ id: 'm', clientHeld: true }] }
      : { status: 200, body: { channelId: 'c' } };
  } };
  const requester = { async api(path: string, _body?: unknown, deadline?: number) {
    observed.push([path, deadline]);
    return { status: 200, body: [{ id: 'c', clientHeld: true }] };
  } };
  await createVisibleIntegratedClientHeldChannel(owner, requester, 'm');
  expect(observed.map(([, deadline]) => deadline)).toEqual([10_100, 10_100, 10_600]);
});

it('retains the grant refusal when its concurrent requester read fails', async () => {
  const grantHttp = vi.fn();
  const request = { requestId: 'fresh', channelId: 'c', direction: 'outbound' };
  let posted = false;
  const requester = {
    async request() { return { requests: posted ? [request] : [] }; },
    async api(_path: string, body?: unknown) {
      if (!body) throw new Error('requester read expired');
      posted = true;
      return { status: 200, body: { requestId: request.requestId } };
    },
  };
  const owner = {
    async request() { return { grants: [] }; },
    async api(path: string) {
      if (path.endsWith('/grant')) return { status: 409, body: { error: 'counterparty_offline' } };
      return { status: 200, body: [{ ...request, direction: 'inbound' }] };
    },
  };
  await expect(exchangeIntegratedContent(requester, owner, 'c', 'original', Date.now() + 1000, () => {}, grantHttp))
    .rejects.toThrow('requester read expired');
  expect(grantHttp).toHaveBeenCalledExactlyOnceWith({ status: 409, disposition: 'counterparty_offline' });
});
