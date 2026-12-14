/// <reference lib="es2024.promise" />
import { hkdfSync } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { secretboxDecrypt, secretboxEncrypt, verifyChannelOperationV2, type ChannelOperationV2 } from '@resonance/core';
import { allowedEndpoint, exchangeIce, NEGOTIATION_MS, validDescription, validateIceConfig,
  type IceConfig, type IceDescription } from './ice-signaling.js';
import type { LocalStore, StoredPairwiseChannel } from './store.js';
import type { RelayClient } from './relay-client.js';

export type DirectPath = 'udp' | 'turn';
export interface DirectChannel {
  ready: Promise<DirectPath>;
  send(operation: ChannelOperationV2): Promise<void>;
  stop(): void;
}

const CHUNK = 1024;
const MAX_CHUNKS = 24; // v2 ciphertext <= 16,400 bytes before base64 plus signed metadata

/** An authenticated, bounded stop-and-wait stream over the nominated ICE pair. */
export function openDirectChannel(
  channel: StoredPairwiseChannel, config: IceConfig, store: LocalStore, relay: RelayClient,
  receive: (operation: ChannelOperationV2) => boolean,
): DirectChannel {
  if (!relay.allowsDirectChannels || channel.status !== 'active' || !channel.sharedKey
    || !channel.partnerRelationshipId || !channel.partnerRelationshipKey || !channel.partnerMailbox
    || !channel.channelId || !channel.accept) throw new Error('Direct transport requires active, non-private consent');
  validateIceConfig(config);
  const maxChunks = channel.offer.hybrid ? MAX_CHUNKS + 8 : MAX_CHUNKS; // dual signature overhead
  const controlling = channel.localKeys.relationshipId < channel.partnerRelationshipId;
  const loopback = config.stun.host === '127.0.0.1';
  // Isolate library debug output and reclaim even a partially allocated TURN socket on abort.
  const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './ice-worker.ts' : './ice-worker.js', import.meta.url), {
    workerData: { controlling, config }, env: {}, execArgv: [],
  });
  const abort = new AbortController();
  const ready = Promise.withResolvers<DirectPath>();
  let outbound: Uint8Array | undefined;
  let inbound: Uint8Array | undefined;
  let pending: { id: string; ack: () => void; fail: () => void } | undefined;
  let assembly: { id: string; parts: Buffer[]; received: number } | undefined;
  let connected = false;
  const deadline = setTimeout(stop, NEGOTIATION_MS);
  function stop() {
    if (abort.signal.aborted) return;
    abort.abort();
    clearTimeout(deadline);
    connected = false;
    pending?.fail();
    ready.reject(new Error('ICE negotiation failed or timed out'));
    outbound?.fill(0);
    inbound?.fill(0);
    void worker.terminate();
  }

  async function negotiate(local: IceDescription) {
    local.candidates = local.candidates.filter(c => allowedEndpoint(c.host, c.port, loopback));
    if (!validDescription(local, loopback)) throw new Error('No usable ICE candidate');
    const remote = await exchangeIce(channel, store, relay, local, controlling, loopback, abort.signal);
    abort.signal.throwIfAborted();
    if (!relay.allowsDirectChannels) return stop();
    function key(from: string, to: string) {
      return new Uint8Array(hkdfSync('sha256', channel.sharedKey!, channel.channelId!,
        'resonance:ice:v1:' + from + ':' + to, 32));
    }
    outbound = key(local.username, remote.username);
    inbound = key(remote.username, local.username);
    worker.postMessage({ remote });
  }

  function post(plain: Buffer, expiresAt?: number) {
    const { nonce, ciphertext } = secretboxEncrypt(plain, outbound!);
    worker.postMessage({ expiresAt, packet: Buffer.concat([Buffer.of(0x80), nonce, ciphertext]) });
  }

  // Encrypted header: chunk count (zero for ACK), index, fixed-length v2 message ID.
  function onPacket(packet: Uint8Array) {
    if (!inbound || packet.length < 90 || packet.length > 1200) return;
    const bytes = secretboxDecrypt(packet.slice(25), packet.slice(1, 25), inbound);
    if (!bytes || bytes.length < 49 || bytes.length > 49 + CHUNK) return;
    const [count, index] = bytes;
    const id = Buffer.from(bytes.slice(2, 49)).toString();
    if (!count) {
      if (bytes.length === 49 && !index && pending?.id === id) pending.ack();
      return;
    }
    if (count > maxChunks || index >= count) return;
    if (assembly?.id !== id) assembly = { id, parts: new Array(count), received: 0 };
    if (assembly.parts.length !== count || assembly.parts[index]) return;
    assembly.parts[index] = Buffer.from(bytes.slice(49));
    if (++assembly.received !== count) return;
    const complete = assembly;
    assembly = undefined;
    const operation = JSON.parse(Buffer.concat(complete.parts).toString());
    if (verifyChannelOperationV2(operation) && operation.messageId === id && receive(operation)) {
      post(Buffer.concat([Buffer.of(0, 0), Buffer.from(id)]));
    }
  }

  worker.on('error', stop).on('exit', stop).on('message', event => {
    if (abort.signal.aborted) return;
    if (event.failed || !relay.allowsDirectChannels) stop();
    else if (event.description) void negotiate(event.description).catch(stop);
    else if (event.path) {
      clearTimeout(deadline);
      connected = true;
      ready.resolve(event.path);
    } else if (event.packet) {
      try { onPacket(event.packet); } catch { /* Invalid or uncommitted operations never receive an ACK. */ }
    }
  });

  return {
    ready: ready.promise,
    stop,
    async send(operation) {
      if (!relay.allowsDirectChannels) stop();
      if (!connected || pending) throw new Error('Direct channel unavailable or busy');
      const body = Buffer.from(JSON.stringify(operation));
      const count = Math.ceil(body.length / CHUNK);
      if (count > maxChunks) throw new Error('Direct message too large');
      const ack = Promise.withResolvers<void>();
      pending = { id: operation.messageId, ack: ack.resolve, fail: () => ack.reject(new Error('Direct delivery unconfirmed')) };
      const transmit = () => {
        if (!relay.allowsDirectChannels || Date.now() >= operation.expiresAt) return stop();
        for (let i = 0; i < count; i++) {
          const part = body.subarray(i * CHUNK, (i + 1) * CHUNK);
          post(Buffer.concat([Buffer.of(count, i), Buffer.from(operation.messageId), part]), operation.expiresAt);
        }
      };
      const retry = setInterval(transmit, 1000);
      const timeout = setTimeout(pending.fail, 3500);
      try {
        transmit();
        await ack.promise;
      } finally {
        clearInterval(retry);
        clearTimeout(timeout);
        pending = undefined;
      }
    },
  };
}
