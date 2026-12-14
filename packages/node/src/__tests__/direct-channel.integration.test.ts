import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createSocket, type Socket } from 'node:dgram';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { Message, methods, classes, parseMessage } from 'werift-ice';
import { createPublicationRecord, generatePublicationKeyMaterial } from '@resonance/core';
import { createRelayServer } from '@resonance/relay';
import { createPairwiseChannelManagerV2 } from '../pairwise-channel-v2.js';
import { createRelayClient } from '../relay-client.js';
import { DB_FILENAME, deriveStoreKey, IDENTITY_FILENAME } from '../config.js';
import { createIdentityManager } from '../identity.js';
import { openStoreAsync, type StoredPairwiseChannel } from '../store.js';
import { allowedEndpoint, readIce, sealIce, validDescription } from '../ice-signaling.js';

const host = '127.0.0.1';

// Loopback-only STUN and a minimal long-term credential TURN allocation per source.
// With traversal blocked, the mapped port is unreachable but both allocations work.
async function traversalServer(blocked: boolean, noCandidate = false) {
  const sockets: Socket[] = [];
  async function bind() {
    const socket = createSocket('udp4');
    sockets.push(socket);
    socket.bind(0, host);
    await once(socket, 'listening');
    return socket;
  }
  const server = await bind();
  const unreachable = await bind();
  const username = 'local-test';
  const password = randomBytes(16).toString('hex');
  const realm = 'test';
  const key = createHash('md5').update([username, realm, password].join(':')).digest();
  const allocations = new Map<number, { socket: Socket; channels: Map<number, number> }>();
  const stats = { bindings: 0, forwarded: 0, leaked: false, dropAcks: false, dropClose: false, dropped: 0, unsignedReplies: 0 };
  const probes = new Set<string>();
  server.on('message', async (bytes, { port }) => {
    const request = parseMessage(bytes);
    if (!request) {
      const allocation = allocations.get(port);
      const peer = allocation?.channels.get(bytes.readUInt16BE());
      if (allocation && peer) {
        stats.forwarded++;
        stats.leaked ||= bytes.includes('private disclosure');
        allocation.socket.send(bytes.subarray(4, 4 + bytes.readUInt16BE(2)), peer, host);
      }
      return;
    }
    const { messageMethod: method, transactionId } = request;
    if (probes.has(request.transactionIdHex)) {
      stats.unsignedReplies++;
      return;
    }
    const reply = new Message(method, classes.RESPONSE, transactionId);
    if (method === methods.BINDING) {
      stats.bindings++;
      // A role-conflict request before exchange must not even elicit an error response.
      for (const role of ['ICE-CONTROLLING', 'ICE-CONTROLLED'] as const) {
        const probe = new Message(methods.BINDING, classes.REQUEST)
          .setAttribute('USERNAME', 'unknown:unknown').setAttribute(role, 1n).addFingerprint();
        probes.add(probe.transactionIdHex);
        server.send(probe.bytes, port, host);
      }
      // A low mapped port is filtered locally before ICE signaling or peer traffic.
      const mapped = noCandidate ? 1 : blocked ? unreachable.address().port : port;
      reply.setAttribute('XOR-MAPPED-ADDRESS', [host, mapped]);
    } else if (!parseMessage(bytes, key)) {
      reply.messageClass = classes.ERROR;
      reply.setAttribute('ERROR-CODE', [401, 'Unauthorized']).setAttribute('REALM', realm)
        .setAttribute('NONCE', Buffer.from('nonce'));
    } else {
      if (method === methods.ALLOCATE) {
        const socket = await bind();
        const channels = new Map<number, number>();
        allocations.set(port, { socket, channels });
        socket.on('message', (data, source) => {
          if (stats.dropClose && data.length > 90 && data[0] === 0x80) {
            stats.dropClose = false;
            return;
          }
          if (stats.dropAcks && data.length === 90 && data[0] === 0x80) {
            stats.dropped++;
            return;
          }
          const channel = [...channels].find(([, peer]) => peer === source.port)?.[0];
          if (!channel) return;
          const header = Buffer.alloc(4);
          header.writeUInt16BE(channel);
          header.writeUInt16BE(data.length, 2);
          server.send(Buffer.concat([header, data]), port, host);
        });
        reply.setAttribute('XOR-RELAYED-ADDRESS', [host, socket.address().port])
          .setAttribute('XOR-MAPPED-ADDRESS', [host, port]).setAttribute('LIFETIME', 600);
      } else if (method === methods.CHANNEL_BIND) {
        const peer = request.getAttributeValue('XOR-PEER-ADDRESS');
        if (peer[0] !== host) return;
        allocations.get(port)!.channels.set(request.getAttributeValue('CHANNEL-NUMBER'), peer[1]);
      }
      reply.addMessageIntegrity(key);
    }
    server.send(reply.addFingerprint().bytes, port, host);
  });
  const stun = { host, port: server.address().port };
  return {
    stats, config: { stun, ...(blocked && { turn: { ...stun, username, password } }) },
    close() { for (const socket of sockets) socket.close(); },
  };
}

async function exerciseCli(channel: StoredPairwiseChannel, relayUrl: string, traversal: Awaited<ReturnType<typeof traversalServer>>,
  peer: ReturnType<typeof createPairwiseChannelManagerV2>) {
  const data = mkdtempSync(join(tmpdir(), 'ice-cli-'));
  const password = 'local-test-password';
  const id = channel.channelId!;
  const config = join(data, 'private-ice.json');
  const logs = join(data, 'logs');
  async function run(input: string) {
    const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../cli.ts', import.meta.url)),
      '--log-dir', logs, '--log-level', 'debug', 'channel', id, '--relay', relayUrl, '--password', password, '--ice', config],
    { env: { ...process.env, RESONANCE_DATA_DIR: data }, timeout: 25_000 });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const finished = once(child, 'close');
    child.stdin.end(input);
    const [code] = await finished;
    const events = stderr.trim().split('\n').map(line => JSON.parse(line).event);
    return { code, stdout, stderr, events };
  }
  try {
    const identity = await createIdentityManager(join(data, IDENTITY_FILENAME)).create(password);
    const store = await openStoreAsync(join(data, DB_FILENAME), deriveStoreKey(identity));
    store.upsertPairwiseChannel(channel);
    store.close();
    writeFileSync(config, 'invalid secret configuration');
    const invalid = await run('');
    expect(invalid).toMatchObject({ code: 1, events: ['command_started', 'ice_unavailable'] });
    expect(traversal.stats.bindings).toBe(0);
    writeFileSync(config, JSON.stringify(traversal.config));
    const [result, path] = await Promise.all([
      run('/status\n/disclose general private disclosure\n/sync\n/close\n'),
      peer.openDirect(id, traversal.config),
    ]);
    expect(path).toBe(traversal.stats.dropAcks ? 'turn' : 'udp');
    expect(result).toMatchObject({ code: 0, events: ['command_started', 'command_completed'] });
    expect(result.stdout).toContain(`ICE (${path})`);
    // Both paths must deliver the disclosure to the live receiver before mailbox sync.
    const beforeSync = peer.listMessages(id);
    expect(beforeSync[0]).toMatchObject({ sequence: 0, direction: 'received', content: { text: 'private disclosure' } });
    if (traversal.stats.dropAcks) {
      expect(traversal.stats.dropped).toBeGreaterThan(0);
      expect(result.stdout).toContain('Sent [general, relay-bridged]');
      expect(beforeSync).toHaveLength(1);
    } else {
      expect(result.stdout).toContain('Sent [general, direct]');
    }
    // A slow but valid UDP receipt can also put the following close on the
    // mailbox. Only the close may be new, never the already delivered message.
    expect((await peer.syncMailboxes()).channelOperationsProcessed).toBe(2 - beforeSync.length);
    expect(peer.getByChannelId(id)).toMatchObject({ status: 'closed', lastInboundSequence: 1 });
    expect(result.stdout).toContain('State: active');
    expect(result.stdout).toContain('Processed 0 channel operation(s)');
    expect(result.stdout).toContain('Channel closed.');
    expect(peer.listMessages(id)).toMatchObject([
      { direction: 'received', content: { text: 'private disclosure' } },
      { kind: 'close', sequence: 1, direction: 'received' },
    ]);
    const diagnostics = readFileSync(join(logs, 'current.ndjson'), 'utf8');
    expect(diagnostics).toBe(invalid.stderr + result.stderr);
    for (const secret of [config, host, id, password, 'private disclosure', 'secret configuration',
      traversal.config.turn?.password ?? 'local-test']) {
      expect(diagnostics).not.toContain(secret);
    }
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
}

const fieldScript = fileURLToPath(new URL('../../scripts/connectivity.ts', import.meta.url));

it('rejects private routes and absent opt-in before opening the profile without echoing settings', async () => {
  const root = mkdtempSync(join(tmpdir(), 'field-denied-'));
  const file = join(root, 'config');
  try {
    for (const denied of [{ allowAddressDisclosure: false }, { privateEntryUrls: ['private'] }]) {
      writeFileSync(file, JSON.stringify({
        profile: root, password: 'secret', channelId: 'private-channel', relay: 'ws://127.0.0.1:9090',
        ice: { stun: { host, port: 3478 } }, allowAddressDisclosure: true, ...denied,
      }), { mode: 0o600 });
      const child = spawn(process.execPath, ['--import', 'tsx', fieldScript, 'A', 'loopback', file]);
      let output = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
      expect((await once(child, 'close'))[0]).toBe(1);
      expect(JSON.parse(output)).toMatchObject({ failure: 'configuration', successes: 0, connections: [] });
      for (const value of [host, root, 'secret', 'private-channel']) expect(output.includes(value)).toBe(false);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

async function exerciseFieldPair(channels: StoredPairwiseChannel[],
  traversal: Awaited<ReturnType<typeof traversalServer>>, route: 'turn' | 'udp' | 'relay-bridged') {
  const loseReceipts = route === 'turn';
  const root = mkdtempSync(join(tmpdir(), 'field-pair-'));
  const password = randomBytes(16).toString('hex');
  // Use a dedicated relationship relay for the two already consented profiles.
  // Setup and the lost acceptance alone spend five of ten local writes per minute.
  const mailbox = createRelayServer({ host, port: 0, persistDir: join(root, 'relay') });
  try {
    await mailbox.start();
    const relay = 'ws://127.0.0.1:' + mailbox.getListeningPort();
    const configs = await Promise.all(channels.map(async (channel, i) => {
      const profile = mkdtempSync(join(root, 'profile-'));
      const identity = await createIdentityManager(join(profile, IDENTITY_FILENAME)).create(password);
      const store = await openStoreAsync(join(profile, DB_FILENAME), deriveStoreKey(identity));
      store.upsertPairwiseChannel(channel);
      store.close();
      const file = join(root, String(i));
      writeFileSync(file, JSON.stringify({
        profile, password, channelId: channel.channelId, relay, ice: traversal.config, allowAddressDisclosure: true,
      }), { mode: 0o600 });
      return file;
    }));
    const waiting = new Map<string, number>();
    const children = configs.map((file, i) => spawn(process.execPath,
      ['--import', 'tsx', fieldScript, i ? 'B' : 'A', 'loopback', file], { timeout: 40_000 }));
    const results = await Promise.all(children.map(async child => {
      let stdout = '', stderr = '';
      child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
      createInterface({ input: child.stderr }).on('line', line => {
        stderr += line + '\n';
        if (!line.endsWith('(both ready? type go)')) return;
        waiting.set(line, (waiting.get(line) ?? 0) + 1);
        if (waiting.get(line) === 2) {
          traversal.stats.dropAcks = loseReceipts && line.startsWith('change-network');
          for (const peer of children) peer.stdin.write('go\n');
        }
      });
      const [code] = await once(child, 'close');
      if (code !== 0) for (const peer of children) peer.stdin.end();
      return { code, stdout, stderr };
    }));
    for (const [index, { code, stdout, stderr }] of results.entries()) {
      for (const secret of [root, password, host, relay, channels[index].channelId!, 'probe-',
        traversal.config.turn?.password ?? 'local-test']) expect((stdout + stderr).includes(secret)).toBe(false);
      const result = JSON.parse(stdout);
      expect(code, stdout).toBe(0);
      expect(result).toMatchObject({
        role: index ? 'B' : 'A', scenario: 'loopback', attempts: 1, successes: 1,
        consentActive: true, reopened: true, closed: true, failure: null, relayFailures: 0,
        connections: Array(2).fill({ route, connectMs: expect.any(Number) }),
      });
      expect(result.inbound.map((m: { sequence: number }) => m.sequence)).toEqual(index ? [0, 1, 2, 3] : [0, 1, 2]);
      expect(result.sends.map((m: { sequence: number }) => m.sequence)).toEqual(index ? [0, 1, 2] : [0, 1, 2, 3]);
      const receipt = route === 'relay-bridged' ? 'deposit' : 'peer';
      expect(result.sends[0]).toMatchObject({ receipt, route });
      expect(result.sends[2]).toMatchObject({ receipt, route });
      if (route === 'relay-bridged') {
        expect(result.inbound).toMatchObject(Array(index ? 4 : 3).fill({ via: 'mailbox' }));
        expect(result.sends).toMatchObject(Array(index ? 3 : 4).fill({ receipt, route }));
      }
      if (loseReceipts) {
        expect(result.sends[1]).toMatchObject({ receipt: 'deposit', route: 'relay-bridged' });
        if (index === 1) expect(result.inbound[1].via).toBe('ice');
      }
      if (process.env.RESONANCE_PRINT_CONNECTIVITY === '1') process.stdout.write(stdout);
    }
    if (loseReceipts) expect(traversal.stats.dropped).toBeGreaterThan(0);
    expect(mailbox.getStats().mailbox_envelopes).toBe(0);
  } finally {
    await mailbox.stop();
    rmSync(root, { recursive: true, force: true });
  }
}

it('transfers a large dual-signed disclosure over a hybrid direct channel', async () => {
  vi.stubEnv('RESONANCE_CHANNEL_PQ', 'require-hybrid');
  try { await exerciseTransport('hybrid'); } finally { vi.unstubAllEnvs(); }
}, 35000);

it.each(['field-udp', 'field-fallback', 'field-mailbox'])('runs two connectivity observers (%s)', exerciseTransport, 50_000);
it.each(['udp', 'turn', 'fallback', 'offline', 'negotiation', 'revoked', 'cancel', 'cli', 'cli-fallback'])(
  'handles v2 transport after consent (%s)', exerciseTransport, 35_000);

async function exerciseTransport(scenario: string) {
  const path = scenario === 'field-mailbox' ? 'relay-bridged'
    : ['field-udp', 'udp', 'hybrid', 'negotiation', 'cli'].includes(scenario) ? 'udp' : 'turn';
  const traversal = await traversalServer(path === 'turn', path === 'relay-bridged');
  const persistDir = mkdtempSync(join(tmpdir(), 'resonance-ice-'));
  const server = createRelayServer({ host, port: 0, persistDir });
  await server.start();
  const relayUrl = 'ws://127.0.0.1:' + server.getListeningPort();
  let revoked = false;
  async function node(itemType: 'offer' | 'need') {
    const store = await openStoreAsync(':memory:', randomBytes(32));
    const client = createRelayClient({
      relayUrl,
      assertDirectExchangeAllowed() {
        if (itemType === 'offer' && revoked) throw new Error('permission revoked');
      },
    });
    const deposit = vi.spyOn(client, 'depositRelationshipMailboxEnvelope');
    const keys = generatePublicationKeyMaterial();
    const record = createPublicationRecord({
      groupId: 'ice', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64).fill(33),
      itemType, createdAt: Date.now(), expiresAt: Date.now() + 86_400_000,
    }, keys);
    store.insertItem({ id: itemType, type: itemType, rawText: itemType, embedding: new Float32Array([1, 0]), privacyLevel: 'medium' });
    store.insertPublication(itemType, record, keys);
    await client.submitPublicationOperation(record);
    return { store, client, deposit, manager: createPairwiseChannelManagerV2(store, client) };
  }
  const a = await node('offer');
  const b = await node('need');
  let id = '';
  try {
    await a.manager.syncMailboxes();
    await b.manager.syncMailboxes();
    const matchId = a.store.listMailboxMatches()[0].matchId;
    await a.manager.initiate(matchId);
    await expect(a.manager.openDirect(matchId, traversal.config)).rejects.toThrow();
    // A server-side commit followed by a lost response must not authorize ICE.
    const deposit = b.client.depositMailboxEnvelope.bind(b.client);
    vi.spyOn(b.client, 'depositMailboxEnvelope').mockImplementationOnce(async (...args) => {
      await deposit(...args);
      throw new Error('acceptance response lost');
    });
    await expect(b.manager.syncMailboxes()).rejects.toThrow('acceptance response lost');
    const pendingConsent = b.manager.getByMatchId(matchId)!;
    expect(pendingConsent.status).toBe('accept-pending');
    await expect(b.manager.openDirect(pendingConsent.channelId!, traversal.config)).rejects.toThrow(/consent/);
    expect(b.deposit).not.toHaveBeenCalled();
    await a.manager.syncMailboxes();
    await b.manager.syncMailboxes();
    const alice = a.manager.getByMatchId(matchId)!;
    const bob = b.manager.getByMatchId(matchId)!;
    id = alice.channelId!;
    expect(bob).toMatchObject({ status: 'active', channelId: id, accept: pendingConsent.accept });
    if (scenario.startsWith('field-')) {
      await exerciseFieldPair([alice, bob], traversal, path);
      expect(server.getStats().mailbox_envelopes).toBe(0);
      return;
    }
    if (scenario === 'cli' || scenario === 'cli-fallback') {
      traversal.stats.dropAcks = scenario === 'cli-fallback';
      await exerciseCli(alice, relayUrl, traversal, b.manager);
      expect(server.getStats().mailbox_envelopes).toBe(0);
      return;
    }
    const guarded = createRelayClient({ relayUrl, assertDirectExchangeAllowed() { throw new Error('revoked'); } });
    await expect(createPairwiseChannelManagerV2(a.store, guarded).openDirect(id, traversal.config))
      .rejects.toThrow(/non-private/);
    guarded.disconnect();
    const privateRelay = createRelayClient({ relayUrl, privateEntryUrls: ['ws://localhost:9091'] });
    await expect(createPairwiseChannelManagerV2(a.store, privateRelay).openDirect(id, traversal.config))
      .rejects.toThrow(/non-private/);
    privateRelay.disconnect();
    await expect(a.manager.openDirect(id, { stun: { host: '', port: 0 } })).rejects.toThrow(/configuration/);
    expect(traversal.stats.bindings).toBe(0);
    const cancelled = a.manager.openDirect(id, traversal.config);
    a.manager.disconnectDirect(id);
    await expect(cancelled).rejects.toThrow(/failed/);
    if (scenario === 'negotiation') {
      // Fail a real ICE session during signaling without disabling the mailbox.
      const [controller, peer] = alice.localKeys.relationshipId < bob.localKeys.relationshipId ? [a, b] : [b, a];
      controller.deposit.mockRejectedValueOnce(new Error('ICE signaling unavailable'));
      expect(await controller.manager.openDirect(id, traversal.config)).toBe('relay-bridged');
      expect(traversal.stats.bindings).toBeGreaterThan(0);
      await controller.manager.sendDisclosure(id, 'via mailbox', 'general');
      expect((await peer.manager.syncMailboxes()).channelOperationsProcessed).toBe(1);
      expect(controller.manager.getTransportQuality(id)?.lastMode).toBe('relay-bridged');
      expect(server.getStats().mailbox_envelopes).toBe(0);
      return;
    }
    const received = vi.fn();
    const paths = await Promise.all([
      a.manager.openDirect(id, traversal.config), b.manager.openDirect(id, traversal.config, received),
    ]);
    expect(paths).toEqual([path, path]);
    expect(traversal.stats.bindings).toBeGreaterThanOrEqual(2);
    expect(traversal.stats.unsignedReplies).toBe(0);
    const envelope = a.deposit.mock.calls[0][2];
    const signal = readIce(bob, envelope)!;
    expect(signal.description.candidates.length).toBeGreaterThan(0);
    expect(JSON.stringify(envelope)).not.toContain(host);
    expect(JSON.stringify(signal)).not.toContain(traversal.config.turn?.password ?? 'local-test');
    expect(readIce(alice, envelope)).toBeUndefined();
    expect(readIce({ ...bob, channelId: 'foreign' }, envelope)).toBeUndefined();
    expect(readIce(bob, { ...envelope, expiresAt: Date.now() - 1 })).toBeUndefined();
    expect(readIce(bob, { ...envelope, ciphertext: envelope.ciphertext.slice(4) })).toBeUndefined();
    expect(readIce(bob, sealIce({ ...alice, localKeys: bob.localKeys }, signal.description, null))).toBeUndefined();

    const text = 'private disclosure'.repeat(scenario === 'hybrid' ? 900 : 200);
    await Promise.all([a.manager.sendDisclosure(id, text, 'general'), b.manager.sendDisclosure(id, 'reply', 'specific')]);
    expect(received).toHaveBeenCalledOnce();
    expect(b.manager.listMessages(id)).toContainEqual(expect.objectContaining({ direction: 'received', content: expect.objectContaining({ text }) }));
    for (const side of [a, b]) {
      expect(side.manager.getByChannelId(id)).toMatchObject({ lastInboundSequence: 0, nextOutboundSequence: 1, pendingOutbound: null });
    }
    if (path === 'turn') {
      expect(traversal.stats.forwarded).toBeGreaterThan(0);
      expect(traversal.stats.leaked).toBe(false);
      if (scenario === 'cancel') {
        traversal.stats.dropAcks = true;
        const withdraw = createPairwiseChannelManagerV2(a.store, a.client);
        let outcome: string | undefined;
        received.mockImplementationOnce(() => { outcome = withdraw.cancelAndClose(id); });
        await expect(a.manager.sendDisclosure(id, 'synthetic', 'general')).rejects.toMatchObject({ outcome: 'unknown' });
        expect(outcome).toBe('unknown');
        expect(server.getStats().mailbox_envelopes).toBe(0);
        await withdraw.close(id);
        expect(server.getStats().mailbox_envelopes).toBe(1);
        await b.manager.syncMailboxes();
        expect(b.manager.listMessages(id).filter(m => m.direction === 'received').map(m => m.sequence)).toEqual([0, 1, 2]);
        expect(b.manager.getByChannelId(id)?.status).toBe('closed');
        expect(server.getStats().mailbox_envelopes).toBe(0);
        return;
      }
      if (scenario === 'revoked') {
        traversal.stats.dropAcks = true;
        // Revoke between the first committed delivery and the one-second retry.
        received.mockImplementationOnce(() => { revoked = true; });
        await expect(a.manager.sendDisclosure(id, 'last authorized send', 'general'))
          .rejects.toMatchObject({ outcome: 'unknown', message: expect.stringContaining('permission revoked') });
        expect(traversal.stats.dropped).toBe(1);
        expect(server.getStats().mailbox_envelopes).toBe(0);
        expect(a.manager.getByChannelId(id)?.pendingOutbound?.sequence).toBe(1);
        expect(received).toHaveBeenCalledTimes(2);
        return;
      }
      if (scenario === 'fallback' || scenario === 'offline') {
        // The peer commits over real TURN. Suppress every encrypted ACK, not the data.
        traversal.stats.dropAcks = true;
        if (scenario === 'offline') a.deposit.mockRejectedValueOnce(new Error('mailbox down'));
        const sending = a.manager.sendDisclosure(id, 'retry me', 'general');
        if (scenario === 'offline') {
          await expect(sending).rejects.toMatchObject({ outcome: 'unknown' });
          const pending = a.manager.getByChannelId(id)!.pendingOutbound!;
          expect(pending.sequence).toBe(1);
          await a.manager.syncMailboxes({ publicationIds: [], relationshipIds: [alice.localKeys.relationshipId], receiveOnly: true });
          expect(a.manager.getByChannelId(id)?.pendingOutbound?.messageId).toBe(pending.messageId);
          await a.manager.syncMailboxes({ publicationIds: [], relationshipIds: [alice.localKeys.relationshipId] });
          expect(a.deposit.mock.calls[2][2].envelopeId).toBe(a.deposit.mock.calls[1][2].envelopeId);
        } else {
          await sending;
        }
        expect(traversal.stats.dropped).toBeGreaterThan(0);
        expect(a.manager.getTransportQuality(id)).toMatchObject({
          lastMode: 'relay-bridged', directAttempts: 2, directFailures: 1,
          relayFailures: scenario === 'offline' ? 1 : 0,
        });
        expect(a.manager.getByChannelId(id)).toMatchObject({ pendingOutbound: null, nextOutboundSequence: 2 });
        expect(server.getStats().mailbox_envelopes).toBe(1);
        expect((await b.manager.syncMailboxes()).channelOperationsProcessed).toBe(0);
        expect(received).toHaveBeenCalledTimes(2);
        expect(b.manager.listMessages(id).filter(m => m.direction === 'received').map(m => m.sequence)).toEqual([0, 1]);
        await a.manager.sendDisclosure(id, 'after fallback', 'specific');
        await a.manager.close(id);
        expect((await b.manager.syncMailboxes()).channelOperationsProcessed).toBe(2);
        expect(b.manager.getByChannelId(id)).toMatchObject({ status: 'closed', lastInboundSequence: 3 });
        expect(a.manager.getTransportQuality(id)?.directAttempts).toBe(2);
        expect(server.getStats().mailbox_envelopes).toBe(0);
        return;
      }
      traversal.stats.dropClose = true;
      await Promise.all([a.manager.close(id), b.manager.close(id)]);
      expect(traversal.stats.dropClose).toBe(false);
      for (const side of [a, b]) expect(side.manager.listMessages(id).filter(m => m.kind === 'close')).toHaveLength(2);
    } else {
      await a.manager.close(id);
    }
    for (const side of [a, b]) {
      expect(side.manager.getByChannelId(id)).toMatchObject({ status: 'closed', pendingOutbound: null });
      side.manager.disconnectDirect(id);
      await expect(side.manager.openDirect(id, traversal.config)).rejects.toThrow(/consent/);
    }
    for (const side of [a, b]) expect(side.deposit).toHaveBeenCalledOnce();
    expect(server.getStats().mailbox_envelopes).toBe(0);
  } finally {
    for (const side of [a, b]) {
      side.manager.disconnectDirect(id);
      side.client.disconnect();
      side.store.close();
    }
    traversal.close();
    await server.stop();
    rmSync(persistDir, { recursive: true, force: true });
  }
}

it('rejects private or unbounded peer endpoints and never resolves candidate names', () => {
  for (const address of [host, '10.0.0.1', '169.254.169.254', '192.168.1.1', 'peer.local', '224.0.0.1']) {
    expect(allowedEndpoint(address, 54321, false)).toBe(false);
  }
  expect(allowedEndpoint('8.8.8.8', 53, false)).toBe(false);
  expect(validDescription({ username: 'a'.repeat(32), password: 'b'.repeat(48),
    candidates: Array(9).fill({ host, type: 'srflx', port: 55555 }) }, true)).toBe(false);
});
