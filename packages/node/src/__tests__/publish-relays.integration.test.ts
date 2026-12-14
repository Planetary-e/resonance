import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createMessage, createPublicationOperationFrame, EmbeddingEngine, generateIdentity, getSharedProjectionMatrix, hashEmbedding,
  MessageTypes, parsePublicationOperationFrame, serializeMessage, type PublicationOperation,
} from '@resonance/core';
import { createRelayServer } from '@resonance/relay';
import { deriveStoreKey, getDbPath } from '../config.js';
import { createIdentityManager } from '../identity.js';
import { createRelayClient } from '../relay-client.js';
import { openStoreAsync } from '../store.js';
import { publishCommand } from '../commands/publish.js';
import { statusCommand } from '../commands/status.js';
import { withdrawCommand } from '../commands/withdraw.js';
import { upgradeV2Command } from '../commands/upgrade-v2.js';
import { publicationUrls } from '../publication-relays.js';

const password = 'relay-publish-test-password';
const original = 'private bike pump offer';
const initialExitCode = process.exitCode;
const close: Array<() => Promise<void>> = [];
let dir: string;
let key: Uint8Array;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'publish-relays-'));
  vi.stubEnv('RESONANCE_DATA_DIR', dir);
  key = deriveStoreKey(await createIdentityManager().create(password));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(EmbeddingEngine.prototype, 'initialize').mockResolvedValue();
  vi.spyOn(EmbeddingEngine.prototype, 'embedForMatching').mockResolvedValue(new Float32Array(768).fill(0.1));
  vi.spyOn(EmbeddingEngine.prototype, 'dispose').mockResolvedValue();
});

afterEach(async () => {
  for (const stop of close.splice(0)) await stop();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = initialExitCode;
  rmSync(dir, { recursive: true, force: true });
});

async function saved() {
  const store = await openStoreAsync(getDbPath(), key);
  try {
    const [item] = store.listItems();
    return { item, publication: store.getPublicationForItem(item.id)!, relays: store.getPublicationRelays(item.id) };
  } finally { store.close({ persist: false }); }
}

async function endpoint(reply: (socket: WebSocket, operation: PublicationOperation) => void) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  close.push(async () => {
    for (const socket of server.clients) socket.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const frames: unknown[] = [];
  server.on('connection', socket => socket.on('message', data => {
    const raw = data.toString();
    frames.push(JSON.parse(raw));
    reply(socket, parsePublicationOperationFrame(raw).operation);
  }));
  await once(server, 'listening');
  const address = server.address();
  if (typeof address !== 'object' || !address) throw new Error('Missing fixture address');
  return { url: `ws://127.0.0.1:${address.port}/`, frames };
}

const signer = generateIdentity();
function ack(socket: WebSocket, ref: string, status = 'ok') {
  socket.send(serializeMessage(createMessage(MessageTypes.ACK, { ref, status }, signer)));
}

it('commits to two independent v2 relays and withdraws from both after reopening', async () => {
  const servers = [0, 1].map(i => createRelayServer({
    port: 0, host: '127.0.0.1', persistDir: join(dir, String(i)), identityPassphrase: password,
  }));
  for (const server of servers) {
    await server.start();
    close.push(() => server.stop());
  }
  const urls = servers.map(server => `ws://127.0.0.1:${server.getListeningPort()}/`);
  // The CLI awaits parseAsync at module entry, including logging hooks and cleanup.
  const argv = process.argv;
  try {
    process.argv = [process.execPath, 'resonance', 'publish', '--password', password,
      '--relay', urls[0], '--relay', urls[1], original];
    await import('../cli.js');
  } finally { process.argv = argv; }
  const { item, publication, relays } = await saved();
  expect(relays).toEqual(urls.map(url => ({ url, publish: 'acknowledged' })));
  expect(item.status).toBe('published');
  const search = async (relayUrl: string) => {
    const client = createRelayClient({ relayUrl });
    try {
      const response = await client.searchV2({
        groupId: 'public', fingerprintEpoch: 'pilot-static-v1', itemType: 'offer',
        fingerprint: hashEmbedding(item.embedding, getSharedProjectionMatrix()), k: 5, threshold: 0.7,
      });
      return response.results.map(result => result.publicationId);
    } finally { client.disconnect(); }
  };
  for (const url of urls) expect(await search(url)).toEqual([publication.publicationId]);
  await withdrawCommand(item.id, { password });
  expect((await saved()).relays).toEqual(urls.map(url => ({ url, publish: 'acknowledged', withdraw: 'acknowledged' })));
  for (const url of urls) expect(await search(url)).toEqual([]);
  for (const server of servers) {
    expect(server.getStats()).toMatchObject({ active_publications: 0, retained_tombstones: 1 });
  }
  expect(process.exitCode).toBe(initialExitCode);
});

it('sends one identical signed record concurrently, deduplicates URLs and tracks ambiguous replies', async () => {
  // Neither peer answers until both have the record. Sequential fallback cannot pass.
  const waiting: WebSocket[] = [];
  function waitForBoth(socket: WebSocket, op: PublicationOperation) {
    if (op.kind !== 'publication') return ack(socket, op.publicationId);
    waiting.push(socket);
  }
  const first = await endpoint(waitForBoth);
  const second = await endpoint(waitForBoth);
  const lost = await endpoint((socket, op) => {
    if (op.kind === 'publication') socket.terminate();
    else ack(socket, op.publicationId);
  });
  const sending = publishCommand(original, { password, relay: [first.url.slice(0, -1), second.url, first.url, lost.url] });
  await vi.waitFor(() => expect(waiting).toHaveLength(2), { timeout: 3000 });
  const beforeReply = await saved();
  waiting.forEach(peer => ack(peer, beforeReply.publication.publicationId));
  await sending;
  const { item, publication, relays } = await saved();
  expect(beforeReply.relays).toEqual([first, second, lost].map(({ url }) => ({ url, publish: 'unconfirmed' })));
  expect(relays).toEqual([
    { url: first.url, publish: 'acknowledged' }, { url: second.url, publish: 'acknowledged' },
    { url: lost.url, publish: 'unconfirmed' },
  ]);
  expect(item.status).toBe('published');
  expect(process.exitCode).toBe(1);
  expect(EmbeddingEngine.prototype.embedForMatching).toHaveBeenCalledTimes(1);
  const diagnostics = vi.mocked(console.error).mock.calls;
  expect(JSON.parse(diagnostics[0][0])).toMatchObject({ event: 'publication_partial', level: 'warn' });
  for (const peer of [first, second, lost]) {
    expect(peer.frames).toEqual([createPublicationOperationFrame(publication.record)]);
    expect(readFileSync(getDbPath()).includes(peer.url)).toBe(false);
  }
  vi.mocked(console.log).mockClear();
  await statusCommand({ password, relays: true });
  const output = vi.mocked(console.log).mock.calls.flat().join('\n');
  expect(output).toContain(item.id);
  expect(output).toContain(first.url + '  publication acknowledged');
  expect(output).toContain(lost.url + '  publication unconfirmed');
  expect(output).not.toContain(original);

  await withdrawCommand(item.id, { password, relay: second.url });
  expect(JSON.parse(diagnostics[1][0])).toMatchObject({ event: 'withdrawal_failed', level: 'error' });
  for (const secret of [original, item.id, first.url, second.url, lost.url, publication.publicationId]) {
    expect(JSON.stringify(diagnostics)).not.toContain(secret);
  }
  expect((await saved()).relays.map(r => r.withdraw)).toEqual([undefined, 'acknowledged', undefined]);
  process.exitCode = initialExitCode;
  await withdrawCommand(item.id, { password });
  const withdrawn = await saved();
  expect(withdrawn.item.status).toBe('withdrawn');
  for (const peer of [first, second, lost]) {
    expect(peer.frames).toHaveLength(2);
    expect(peer.frames[1]).toEqual(createPublicationOperationFrame(withdrawn.publication.tombstone!));
  }
  expect(process.exitCode).toBe(initialExitCode);
});

it('keeps negative and wrong-reference replies local and records a later v2 retry separately', async () => {
  const bad = await endpoint(socket => ack(socket, 'wrong'));
  const denied = await endpoint((socket, op) => ack(socket, op.publicationId, 'error'));
  await publishCommand(original, { password, relay: [bad.url, denied.url] });
  const pending = await saved();
  expect(pending.item.status).toBe('local');
  expect(pending.relays.map(r => r.publish)).toEqual(['unconfirmed', 'rejected']);
  expect(process.exitCode).toBe(1);
  process.exitCode = initialExitCode;
  const retry = await endpoint((socket, op) => ack(socket, op.publicationId));
  await upgradeV2Command({ password, relay: retry.url });
  expect(retry.frames).toEqual(bad.frames);
  expect((await saved()).relays).toEqual([...pending.relays, { url: retry.url, publish: 'acknowledged' }]);
  expect(process.exitCode).toBe(initialExitCode);
});

it('validates the entire bounded selection before inference and honors local-only', async () => {
  const peer = await endpoint(socket => socket.terminate());
  expect(publicationUrls()).toEqual(['ws://localhost:9090/']);
  await expect(publishCommand(original, { password, relay: [peer.url, 'ws://public.example'] })).rejects.toThrow('wss');
  const urls = Array.from({ length: 6 }, (_, i) => `wss://relay${i}.example`);
  await expect(publishCommand(original, { password, relay: urls })).rejects.toThrow('5');
  expect(EmbeddingEngine.prototype.initialize).not.toHaveBeenCalled();
  await publishCommand(original, { password, localOnly: true, relay: [peer.url] });
  expect((await saved()).relays).toEqual([]);
  expect(peer.frames).toEqual([]);
});
