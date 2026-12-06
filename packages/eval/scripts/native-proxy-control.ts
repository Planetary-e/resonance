/** Live isolated transport control; actual IntegratedEdgeProxy, no app workload. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect } from 'node:net';
import { createInterface } from 'node:readline';
import { IntegratedEdgeProxy } from '../src/client-held-integrated-network.js';
import { loadNativeSocketSampler } from '../src/native-socket-disposition.js';

const mode = process.argv[2];
const commands = createInterface({ input: process.stdin });
let resolveCommand: ((value: string) => void) | undefined;
const received: string[] = [];
commands.on('line', line => { if (resolveCommand) { const done=resolveCommand;resolveCommand=undefined;done(line); } else received.push(line); });
const command = () => received.length ? Promise.resolve(received.shift()!) : new Promise<string>(resolve => { resolveCommand=resolve; });
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve,ms));
const timeout = setTimeout(() => { console.error('bounded control timeout'); process.exit(1); },6000);
const proxy = await IntegratedEdgeProxy.start(0,49190,'127.0.0.1',loadNativeSocketSampler());
const client = connect({ host:'127.0.0.1',port:Number(new URL(proxy.endpoint).port),allowHalfOpen:true });
const errors: string[] = []; client.on('error', error => errors.push((error as NodeJS.ErrnoException).code ?? 'other'));
let response = 0; client.on('data',data => { response += data.length; });
const closed = new Promise<void>(resolve => client.once('close',() => resolve()));
await once(client,'connect');
const size = mode==='drain' ? 65536 : 4194304;
client.write(Buffer.alloc(size,120),() => {});
await sleep(100);
const connection = [...(proxy as any).connections.values()][0];
const sampler = loadNativeSocketSampler()!;
const { identity: _identity, ...before } = sampler.snapshot(connection.back._handle.fd);
console.log(JSON.stringify({phase:'pending',mode,size,before,frontPort:new URL(proxy.endpoint).port,nativeInstalled:!!connection.native,proxySampler:!!(proxy as any).sampler}));
const next=await command(); assert.equal(next,mode);
if(mode==='drain') client.end();
else if(mode.startsWith('local-abort')) {
  connection.back.destroy();
  if(mode==='local-abort-drain')console.log(JSON.stringify({phase:'native-closed'}));
}
if(mode!=='drain') client.destroy();
if(mode==='drain') { await once(client,'end');client.end(); }
await closed;
for(let tries=0;tries<200 && !proxy.snapshot().complete;tries++) await sleep(5);
await proxy.stop();
console.log(JSON.stringify({phase:'closed',mode,response,errors,proxy:proxy.snapshot()}));
commands.close();clearTimeout(timeout);
