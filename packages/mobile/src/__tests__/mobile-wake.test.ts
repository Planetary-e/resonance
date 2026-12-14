import { expect, it, vi } from 'vitest';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { createRelayServer } from '@resonance/relay';
import { createMessage, generateIdentity, createMailboxRequest, encodeBase64, openWakeTicket, sealWakeTicket,
  verifyMailboxRequest, WAKE_LIFETIME_MS, type PushAddress } from '@resonance/core';
import { MobileWakes, gatewaySender } from '../../../relay/src/mobile-wake';
import { wakeGateway } from '../../gateway/server';
import { applePayload, googlePayload } from '../../gateway/providers';
import * as bridge from '../bridge-client';
import { connect, makePost, recover, type Post } from '../exchange';

const apns: PushAddress = {provider:'apns', token:'aa'.repeat(32)};
const fcm: PushAddress = {provider:'fcm', token:'mock-address:123456789'};
async function gatewayKeys() {
  const keys = await crypto.subtle.generateKey({name:'ECDH', namedCurve:'P-256'}, true, ['deriveBits']);
  const publicKey = encodeBase64(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)));
  return {publicKey, privateKey:keys.privateKey};
}

it('uses distinct padded tickets signed by the mailbox owner, limited to fetch', async () => {
  const {publicKey, privateKey} = await gatewayKeys();
  const post = makePost('private', 'need', new Uint8Array(64), 'wss://example.test');
  const now = Date.now();
  const expires = now + 60_000;
  const [a,b,c] = await Promise.all([apns, apns, fcm].map(address => sealWakeTicket(publicKey, address, expires)));
  expect(a).not.toEqual(b);
  expect(a.length).toBe(c.length);
  expect(await openWakeTicket(privateKey, a, now)).toEqual({...apns, expiresAt:expires});
  await expect(openWakeTicket(privateKey, b, expires)).rejects.toThrow();
  await expect(openWakeTicket((await gatewayKeys()).privateKey, b, now)).rejects.toThrow();
  const request = createMailboxRequest('fetch', post.record, post.keys, [], now, a);
  expect(verifyMailboxRequest(request)).toBe(true);
  expect(verifyMailboxRequest({...request, wakeTicket:b})).toBe(false);
  expect(verifyMailboxRequest({...request, wakeTicket:undefined})).toBe(false);
  expect(() => createMailboxRequest('fetch', post.record, post.keys, [], now, apns.token)).toThrow();
  expect(() => createMailboxRequest('ack', post.record, post.keys, ['env_'+'a'.repeat(43)], now, a)).toThrow();
});

it('limits each registration to one signal and honors cancellation, expiry, replay and owner limits', async () => {
  const {publicKey} = await gatewayKeys();
  const post = makePost('private', 'need', new Uint8Array(64), 'wss://example.test');
  const now = Date.now();
  const ticket = await sealWakeTicket(publicKey, apns, now + WAKE_LIFETIME_MS);
  const send = vi.fn(async () => {});
  const allow = vi.fn(() => true);
  const watches = new MobileWakes(send, 30_000, allow);
  const watch = (t: number, wake?: string) =>
    watches.register(createMailboxRequest('fetch', post.record, post.keys, [], t, wake), post.record, t);
  const notify = (at = now + 10) => watches.notify(post.record.publicationId, at);
  watch(now, ticket);
  notify();
  watch(now, ticket);
  notify();
  watch(now + 1, ticket);
  watch(now + 2);
  watch(now + 1, ticket);
  notify();
  watch(now + 3, ticket);
  notify(now + 3 + WAKE_LIFETIME_MS);
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(1);
  watch(now + 4, ticket);
  allow.mockReturnValue(false);
  notify();
  await Promise.resolve();
  expect(allow).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(1);
  expect(() => gatewaySender({endpoint:'http://example.test', bearer:'x'.repeat(40)})).toThrow();
});

it('accepts only authenticated bounded gateway requests, deduplicates tickets and sends fixed alerts', async () => {
  const {publicKey, privateKey} = await gatewayKeys();
  const send = vi.fn(async (_address: PushAddress) => {});
  const bearer = 'g'.repeat(40);
  const server = wakeGateway(privateKey, bearer, send);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/wake';
    const submit = (body: string, credential = bearer) =>
      fetch(url, {method:'POST', body, headers:{authorization:'Bearer ' + credential}});
    const ticket = await sealWakeTicket(publicKey, fcm, Date.now() + 60_000);
    expect((await submit(ticket, 'x'.repeat(40))).status).toBe(404);
    expect((await submit(ticket + ticket)).status).toBe(413);
    expect((await submit('invalid')).status).toBe(202);
    await Promise.all([submit(ticket), submit(ticket)]);
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(fcm));
    expect(send).toHaveBeenCalledTimes(1);
    const alert = {title:'Resonance', body:'Open the app to check for updates.'};
    expect(JSON.parse(applePayload)).toEqual({aps:{alert}});
    expect(JSON.parse(googlePayload(fcm.token)).message).toEqual({token:fcm.token,
      notification:alert, android:{ttl:'0s', notification:{tag:'updates'}}});
  } finally { server.closeAllConnections(); server.close(); }
});

it('recovers committed matches and consent through a real relay when the push gateway fails', async () => {
  const {publicKey, privateKey} = await gatewayKeys();
  const tickets: string[] = [];
  const port = 42000 + Math.floor(Math.random() * 10000);
  const dir = await mkdtemp(join(tmpdir(), 'mobile-wake-'));
  const server = createRelayServer({host:'127.0.0.1', port, persistDir:dir, mobileWake: async ticket => {
    tickets.push(ticket);
    throw new Error('gateway offline');
  }});
  await server.start();
  try {
    const relay = 'ws://127.0.0.1:' + port;
    const disk = new Map<string, Post>();
    const save = (post: Post) => { disk.set(post.record.publicationId, structuredClone(post)); };
    const fp = new Uint8Array(64).fill(42);
    const a = makePost('my private need', 'need', fp, relay);
    const b = makePost('my private offer', 'offer', fp, relay);
    await recover(a, save, {publicKey, address:apns});
    expect(tickets).toEqual([]);
    await recover(b, save, {publicKey, address:fcm});
    expect(tickets).toHaveLength(1);
    expect(tickets[0]).not.toContain(apns.token);
    expect(await openWakeTicket(privateKey, tickets[0], Date.now())).toMatchObject(apns);
    expect(a.matches).toHaveLength(0);
    await recover(a, save, {publicKey, address:apns});
    expect(a.matches).toHaveLength(1);
    await connect(a, a.matches[0], save);
    expect(tickets).toHaveLength(2);
    expect(await openWakeTicket(privateKey, tickets[1], Date.now())).toMatchObject(fcm);
    await recover(b, save);
    expect(b.matches[0].incoming).toBeDefined();
    await recover(a, save); // opt out with an ordinary signed fetch
    await connect(b, b.matches[0], save);
    expect(tickets).toHaveLength(2);
    await recover(a, save);
    expect(a.matches[0].connected).toBe(true);
    expect(JSON.stringify([...disk.values()])).not.toContain(apns.token);
    expect(JSON.stringify([...disk.values()])).not.toContain(fcm.token);
  } finally {
    await server.stop();
    await rm(dir, {recursive:true, force:true});
  }
});

it.each(['decline', 'close'])('keeps ordinary reads available when the relay starts to %s ticket reads', async mode => {
  const identity = generateIdentity();
  const {publicKey} = await gatewayKeys();
  const server = new WebSocketServer({host:'127.0.0.1', port:0});
  await once(server, 'listening');
  const post = makePost('private', 'need', new Uint8Array(64), 'ws://127.0.0.1:' + (server.address() as AddressInfo).port);
  post.published = true;
  const reads: string[] = [];
  server.on('connection', socket => socket.on('message', data => {
    const {request} = JSON.parse(data.toString());
    const {requestId, mailboxId, wakeTicket} = request;
    reads.push(wakeTicket ? 'ticket' : 'ordinary');
    if (wakeTicket) {
      if (mode === 'close') socket.close();
      else socket.send(JSON.stringify(createMessage('ack', {ref:requestId, status:'error'}, identity)));
    } else {
      socket.send(JSON.stringify(createMessage('mailbox_response',
        {requestId, mailboxId, envelopes:[], mobileWake:true}, identity)));
    }
  }));
  try {
    const push = {publicKey, address:apns};
    await recover(post, () => {}, push);
    expect(reads).toEqual(['ordinary','ticket']);
    await recover(post, () => {});
    await recover(post, () => {}, push);
    expect(reads).toEqual(['ordinary','ticket','ordinary','ticket','ordinary']);
  } finally { server.close(); }
});

it.each([false, true])('never retries a failed bridge rotation write during ticket registration (known support: %s)', async known => {
  const identity = generateIdentity();
  const {publicKey} = await gatewayKeys();
  const post = makePost('private', 'need', new Uint8Array(64), 'wss://entry.example/#bridges');
  post.published = true;
  post.bridgeTarget = identity.did;
  post.replicaRelayIds = [generateIdentity().did];
  const reads: string[] = [];
  const exchange = vi.spyOn(bridge, 'exchangeThroughBridge').mockImplementation(async (_, __, frame) => {
    const {request} = frame as {request: ReturnType<typeof createMailboxRequest>};
    reads.push(request.wakeTicket ? 'ticket' : 'ordinary');
    if (request.wakeTicket) throw new bridge.BridgeStateError(new Error('device full'));
    return createMessage('mailbox_response', {
      requestId: request.requestId, mailboxId: request.mailboxId, envelopes: [], mobileWake: true,
    }, identity);
  });
  try {
    if (known) await recover(post, () => {});
    await expect(recover(post, () => {}, {publicKey, address: apns})).rejects.toThrow('device full');
    expect(reads).toEqual(['ordinary', 'ticket']);
  } finally { exchange.mockRestore(); }
});
