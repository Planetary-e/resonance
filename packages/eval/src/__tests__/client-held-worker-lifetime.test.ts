import { afterEach, expect, it } from 'vitest';
import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IntegratedWorkerLifetime, interrupted, interruptibleDelay, killOwnedProcessGroup } from '../client-held-worker-lifetime.js';

const directories: string[] = [], children: ChildProcess[] = [];
afterEach(async () => { for (const child of children.splice(0)) if (child.exitCode === null && !child.signalCode) { child.kill('SIGKILL'); await once(child, 'exit'); } for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true }); });

it('captures first failure before abort, interrupts setup, joins siblings and seals registration before export', async () => {
 const controller = new AbortController(); const order: string[] = []; let stops = 0;
 const lifetime = new IntegratedWorkerLifetime(controller, error => { expect(controller.signal.aborted).toBe(false); expect(error).toBe(first); order.push('capture'); });
 const first = Error('first setup failure');
 lifetime.register({ stop: async () => { stops++; order.push('stop'); } });
 await expect(lifetime.group([
  async () => { await interruptibleDelay(1); throw first; },
  async () => { try { await interruptibleDelay(60_000, lifetime.signal); order.push('late setup'); } finally { order.push('joined'); } },
 ])).rejects.toBe(first);
 await lifetime.close(); await lifetime.close(); order.push('export');
 expect(stops).toBe(1); expect(order[0]).toBe('capture'); expect(order).not.toContain('late setup'); expect(order.indexOf('joined')).toBeLessThan(order.indexOf('export'));
 expect(() => lifetime.register({ stop: async () => {} })).toThrow();
});

it('cancels a held resolver/IPC await without waiting for its remote completion or dispatching its continuation', async () => {
 const controller = new AbortController(); const lifetime = new IntegratedWorkerLifetime(controller); let late = false;
 let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
 const task = lifetime.run(async () => { await interrupted(held, lifetime.signal); late = true; });
 await Promise.resolve(); lifetime.fail(Error('sibling failed'));
 await expect(task).rejects.toThrow('sibling failed'); await lifetime.close(); release(); await Promise.resolve(); expect(late).toBe(false);
});

it('retains the original failure even if reporting throws and cleanup fails', async () => {
 const lifetime = new IntegratedWorkerLifetime(new AbortController(), () => { throw Error('report failed'); });
 lifetime.register({ stop: async () => { throw Error('stop failed'); } });
 const original = Error('original'); await expect(lifetime.group([async () => { throw original; }])).rejects.toBe(original); await lifetime.close(); expect(lifetime.failure).toBe(original);
});

it('does not drop successfully completed workers from ownership before final cleanup', async () => {
 const lifetime = new IntegratedWorkerLifetime(new AbortController()); let stopped = 0;
 const worker = { stop: async () => { stopped++; } }; lifetime.register(worker);
 await lifetime.group([async () => 1]); expect(lifetime.workers).toEqual([worker]); await lifetime.close(); expect(stopped).toBe(1);
});

// Real partial-start child: opens HTTP and accepts bytes but never emits READY.
// This is an ownership/teardown control, not an app/model/admission workload.
async function partialWorker() {
 const dir = mkdtempSync(join(tmpdir(), 'dec026-partial-worker-')); directories.push(dir);
 const fixture = join(dir, 'child.cjs'); writeFileSync(fixture, `
 const http=require('node:http');const sockets=new Set();let accepts=0,stops=0;
 const server=http.createServer((q,s)=>{process.send({accepted:true});});server.on('connection',s=>{accepts++;sockets.add(s);s.on('close',()=>sockets.delete(s));});
 server.listen(0,'127.0.0.1',()=>process.send({port:server.address().port}));
 process.on('message',async m=>{if(m.command==='stop'){stops++;await Promise.all([...sockets].map(s=>new Promise(r=>{s.once('close',r);s.destroy();})));server.close(()=>{process.send({closed:true,accepts,remaining:sockets.size,stops},()=>process.exit(0));});}});
 `);
 const child = fork(fixture, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }); children.push(child);
 const exited = once(child, 'exit'); const [ready] = await once(child, 'message') as any;
 const accepted = new Promise<void>(resolve => child.on('message',(message:any)=>{ if(message.accepted) resolve(); }));
 let result: any; let stopFlight: Promise<void> | undefined;
 return { child, accepted, url: `http://127.0.0.1:${ready.port}`, get result() { return result; }, stop() {
  return stopFlight ??= (async () => { const response = once(child, 'message'); child.send({command:'stop'}); [result] = await response; await exited; })();
 }};
}

it('closes a genuinely accepted HTTP socket from a never-ready registered worker before export', async () => {
 const lifetime = new IntegratedWorkerLifetime<Awaited<ReturnType<typeof partialWorker>>>(new AbortController());
 const worker = lifetime.register(await partialWorker());
 const fetchController = new AbortController(); const response = fetch(worker.url, {signal:fetchController.signal}).catch(() => undefined);
 await worker.accepted; // Actual server request observation, no wall-only release.
 const failed = Error('peer initialization failed'); lifetime.fail(failed); fetchController.abort();
 await lifetime.close(); await response;
 expect(worker.result).toMatchObject({closed:true,accepts:1,remaining:0,stops:1});
 expect(worker.child.exitCode).toBe(0); expect(() => process.kill(worker.child.pid!,0)).toThrow();
 const exported = JSON.stringify(worker.result); await interruptibleDelay(20); expect(JSON.stringify(worker.result)).toBe(exported);
});

it('joins a sibling partial startup and its cancellation before closing the export boundary', async () => {
 const lifetime = new IntegratedWorkerLifetime<Awaited<ReturnType<typeof partialWorker>>>(new AbortController());
 const worker = lifetime.register(await partialWorker()); let completed = false;
 await expect(lifetime.group([
  async () => { await interruptibleDelay(1); throw Error('first'); },
  async () => { await interruptibleDelay(60_000,lifetime.signal); completed=true; },
 ])).rejects.toThrow('first');
 await lifetime.close(); expect(completed).toBe(false); expect(worker.child.exitCode).toBe(0); expect(worker.result.remaining).toBe(0);
});


it.skipIf(process.platform === 'win32')('terminates an owned loader helper even after its detached root exits', async () => {
 const dir=mkdtempSync(join(tmpdir(),'dec026-owned-helper-')); directories.push(dir);
 const fixture=join(dir,'root.cjs'); writeFileSync(fixture, `const {spawn}=require('node:child_process');const helper=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});process.send({helper:helper.pid});process.on('message',()=>process.exit(0));`);
 const child=fork(fixture,[],{detached:true,stdio:['ignore','ignore','ignore','ipc']}); children.push(child);
 const [message]=await once(child,'message') as any; const exited=once(child,'exit'); child.send({exit:true}); await exited;
 expect(()=>process.kill(message.helper,0)).not.toThrow();
 killOwnedProcessGroup(child,true);
 const deadline=Date.now()+1000;
 let alive=true;
 while(alive&&Date.now()<deadline){try{process.kill(message.helper,0);await interruptibleDelay(10);}catch{alive=false;}}
 expect(alive).toBe(false);
});
