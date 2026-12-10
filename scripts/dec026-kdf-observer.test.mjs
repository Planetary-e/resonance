import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { test } from './dec026-fixture-test.ts';

test('numeric KDF observation forwards exact arguments, return, callback receiver and errors', async () => {
  const saved = { argon2: crypto.argon2, send: process.send, connected: process.connected };
  const messages = [], calls = [];
  const receiver = {}, parameters = { message: 'never-export-this', nonce: new Uint8Array([9]) }, callbackReceiver = {};
  const failure = new Error('original failure');
  crypto.argon2 = function (algorithm, input, callback) {
    calls.push({ self: this, algorithm, input, callback });
    if (input === failure) throw failure;
    if (typeof callback === 'function') queueMicrotask(() => callback.call(callbackReceiver, null, new Uint8Array([1, 2])));
    return 17;
  };
  process.connected = true;
  process.send = (value, callback) => { messages.push(value); callback?.(); return true; };
  try {
    await import('./dec026-kdf-observer.mjs');
    let completed;
    const done = new Promise(resolve => { completed = resolve; });
    const returned = crypto.argon2.call(receiver, 'argon2id', parameters, function (error, key) {
      assert.equal(this, callbackReceiver); assert.equal(error, null); assert.deepEqual(key, new Uint8Array([1, 2])); completed();
    });
    assert.equal(returned, 17); await done;
    assert.equal(calls[0].self, receiver); assert.equal(calls[0].input, parameters);
    assert.deepEqual(messages.map(x => x.kind), ['start', 'end']);
    assert(messages.every(x => Object.keys(x).sort().join(',') === 'atMicros,event,id,kind'));
    assert(messages.every(x => Number.isSafeInteger(x.atMicros)));
    assert.equal(JSON.stringify(messages).includes(parameters.message), false);
    assert.throws(() => crypto.argon2('argon2id', failure, () => {}), value => value === failure);
    assert.deepEqual(messages.slice(2).map(x => x.kind), ['start', 'end']);
    const before = messages.length;
    assert.equal(crypto.argon2('argon2id', parameters), 17);
    assert.equal(messages.length, before, 'invalid callback shape forwards unchanged');
    process.send = () => { throw new Error('diagnostic IPC unavailable'); };
    await new Promise(resolve => crypto.argon2('argon2id', parameters, (error, key) => { assert.equal(error, null); assert.equal(key.length, 2); resolve(); }));
  } finally {
    crypto.argon2 = saved.argon2; syncBuiltinESMExports();
    if (saved.send === undefined) delete process.send; else process.send = saved.send;
    if (saved.connected === undefined) delete process.connected; else process.connected = saved.connected;
  }
});
