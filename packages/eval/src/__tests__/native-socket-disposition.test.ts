import { connect, createServer, Socket } from 'node:net';
import { once } from 'node:events';
import { IntegratedEdgeProxy } from '../client-held-integrated-network.js';
import { expect, it, vi } from 'vitest';
import { observeSocketDisposition, loadNativeSocketSampler, type NativeSocketSampler } from '../native-socket-disposition.js';

const sample = { identity: '0000000000000001', state: 1, outstanding: 0, unsent: 0, unread: 0,
  sentBytes: 0, repeatedBytes: 0, receivedSequenceBytes: 0, ackedSequenceBytes: 1,
  beforeMicros: 10, afterMicros: 11 };
function fixture(sampler: NativeSocketSampler) {
  const socket = new Socket();
  const destroy = vi.fn((_error, done) => done());
  Object.defineProperty(socket, '_handle', { value: { fd: 17, bytesRead: 0 }, configurable: true });
  socket._destroy = destroy;
  const report = observeSocketDisposition(socket, sampler);
  return { socket, destroy, report, finish() { socket._destroy(null, () => {}); } };
}
it('remains disabled without an explicit native module path', () => {
  const previous = process.env.RESONANCE_EVAL_NATIVE_SOCKET_OBSERVER;
  delete process.env.RESONANCE_EVAL_NATIVE_SOCKET_OBSERVER;
  try { expect(loadNativeSocketSampler()).toBeUndefined(); }
  finally { if (previous !== undefined) process.env.RESONANCE_EVAL_NATIVE_SOCKET_OBSERVER = previous; }
});
it('samples the exact descriptor before teardown and never exports the kernel identity', () => {
  const snapshot = vi.fn().mockReturnValueOnce({ ...sample }).mockReturnValueOnce({ ...sample, sentBytes: 300, beforeMicros: 12, afterMicros: 13 });
  const f = fixture({ snapshot }); f.finish();
  expect(snapshot.mock.calls).toEqual([[17], [17]]); expect(f.destroy).toHaveBeenCalledOnce();
  expect(f.report()).toMatchObject({ valid: true, terminal: { sentBytes: 300 }, observationCalls: 2 });
  expect(JSON.stringify(f.report())).not.toContain('identity');
});
it.each(['missing', 'changed', 'regressed', 'incomplete'] as const)('fails closed on %s independent evidence and still tears down', failure => {
  let calls = 0;
  const f = fixture({ snapshot() {
    calls++;
    const timed = { ...sample, beforeMicros: 10 + calls * 2, afterMicros: 11 + calls * 2 };
    if (failure === 'missing') throw new Error('Do not export this private exception');
    if (failure === 'changed' && calls === 2) return { ...timed, identity: '0000000000000002' };
    if (failure === 'regressed') return { ...timed, sentBytes: calls === 1 ? 300 : 0 };
    if (failure === 'incomplete') return { ...timed, receivedSequenceBytes: undefined } as any;
    return timed;
  } });
  f.finish(); expect(f.report().valid).toBe(false); expect(f.destroy).toHaveBeenCalledOnce();
  expect(JSON.stringify(f.report())).not.toContain('private exception');
});
it('does not silently accept the first native observation occurring only at teardown', () => {
  const socket = new Socket(); Object.defineProperty(socket, 'connecting', { value: true });
  Object.defineProperty(socket, '_handle', { value: { fd: 17, bytesRead: 0 }, configurable: true });
  socket._destroy = (_error, done) => done();
  const report = observeSocketDisposition(socket, { snapshot: () => ({ ...sample }) });
  socket._destroy(null, () => {}); expect(report()).toMatchObject({ valid: false, failure: 'initial-unavailable' });
});

it('joins concurrent proxy stop callers only after both physical handles and the final record close', async () => {
  const backend=createServer(socket=>{ socket.on('error',()=>{});socket.resume(); });
  backend.listen(0,'127.0.0.1');await once(backend,'listening');
  const address=backend.address();if(!address || typeof address==='string')throw new Error('Missing fixture address');
  const proxy=await IntegratedEdgeProxy.start(0,address.port,'127.0.0.1');
  const accepted=once(backend,'connection');
  const client=connect(Number(new URL(proxy.endpoint).port),'127.0.0.1');client.on('error',()=>{});
  try {
    await accepted;
    const first=proxy.stop();const joined=proxy.stop();await joined;
    expect(proxy.snapshot()).toMatchObject({complete:true,connections:[{complete:true}]});
    await first;
  } finally { client.destroy();await proxy.stop();await new Promise<void>(resolve=>backend.close(()=>resolve())); }
});
