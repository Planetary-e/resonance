import type { Socket } from 'node:net';
import { readOperatorJson, writeOperatorTextAtomic } from './admission-operator-files.js';
import { join } from 'node:path';
import WebSocket from 'ws';
import {
  BRIDGE_UPLINK, bridgeTicket, bridgeEndpoint, bridgeOrigin, bridgePin, bridgeHints, readBridgeCatalog, relayTlsClientOptions,
  createMessage, isRelayPrivateForwardActiveV1, parseRelayPrivateForwardV1, parsePrivateResponseV1,
  type BridgeHint, type Identity, type RelayTransportKeyV1,
} from '@resonance/core';

function oneFrame(url: string, raw: string, observe?: (socket: Socket) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {...relayTlsClientOptions, followRedirects:false,
      perMessageDeflate:false, maxPayload:524288, handshakeTimeout:3000});
    const timeout = setTimeout(() => ws.terminate(), 8000);
    ws.once('upgrade', res => { if (observe) observe(res.socket); });
    ws.once('open', () => ws.send(raw));
    ws.once('message', (data, binary) => {
      if (!binary) resolve(data.toString());
      ws.close();
    });
    ws.once('error', reject);
    ws.once('close', () => { clearTimeout(timeout); reject(new Error('Bridge route closed')); });
  });
}

// Uses the same local private-forward handler, replay journal and resource gates as a direct TLS relay.
export function startBridgeVolunteer(seeds: string[], directory: string, backendPort: number,
  identity: Identity, transportKey: () => Promise<RelayTransportKeyV1>, allow: (bytes: number) => boolean, observe: (socket: Socket) => void, onBridge: (hint: BridgeHint, custody: boolean) => void) {
  const hints = new Map<string, BridgeHint>();
  for (const seed of seeds) {
    const endpoint = bridgeOrigin(seed) ?? bridgeEndpoint(seed);
    hints.set(endpoint, {endpoint, relayId:bridgePin(seed)});
  }
  const tickets = new Map(seeds.map(s => [bridgeOrigin(s) ?? bridgeEndpoint(s), bridgeTicket(s)]));
  const cache = join(directory, 'bridge-contacts-v1.json');
  function remember(hint: BridgeHint) {
    if (!hint.relayId || typeof hint.relayId !== 'string' || hint.relayId.length > 128) return;
    const endpoint = bridgeEndpoint(hint.endpoint);
    const previous = hints.get(endpoint);
    if (!previous && hints.size >= 16) return;
    if (previous?.relayId && previous.relayId !== hint.relayId) return;
    hints.set(endpoint, {endpoint, relayId:hint.relayId});
  }
  let savedText = '';
  try {
    const saved = readOperatorJson(cache, 65536) as {seeds: string[]; hints: BridgeHint[]};
    if (JSON.stringify(seeds) === JSON.stringify(saved.seeds)) saved.hints.slice(0,16).forEach(remember);
  } catch { /* A fresh installation starts from its configured introductions. */ }
  const links = new Map<string, WebSocket>();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function connect(hint: BridgeHint) {
    if (links.has(hint.endpoint) || links.size >= 4 || !hint.relayId) return;
    const ws = new WebSocket(new URL(BRIDGE_UPLINK, hint.endpoint), {...relayTlsClientOptions,
      perMessageDeflate:false, maxPayload:524288, handshakeTimeout:3000});
    ws.once('upgrade', res => observe(res.socket));
    links.set(hint.endpoint, ws);
    let offered = false;
    let registrationNonce: string | undefined;
    let active = 0;
    const timeout = setTimeout(() => ws.terminate(), 8000);
    ws.on('error', () => ws.terminate());
    ws.on('close', () => { clearTimeout(timeout); links.delete(hint.endpoint); });
    ws.on('message', async (data, binary) => {
      try {
        if (stopped || binary || ws.readyState !== WebSocket.OPEN) throw new Error();
        const raw = data.toString();
        if (!offered) {
          const challenge = JSON.parse(raw);
          if (challenge.type !== 'bridge_challenge_v1' || !/^[a-f0-9-]{36}$/.test(challenge.nonce)) throw new Error();
          offered = true;
          registrationNonce = challenge.nonce;
          const key = await transportKey();
          ws.send(JSON.stringify(createMessage('bridge_offer_v1', {key, nonce:challenge.nonce, bridge:hint.relayId, succession:true, ...(tickets.get(hint.endpoint) ? {ticket:tickets.get(hint.endpoint)} : {})}, identity)));
          clearTimeout(timeout);
          return;
        }
        if (registrationNonce && raw.length < 256) {
          const ack = JSON.parse(raw);
          if (ack.type === 'public_replica_registered_v1' && ack.nonce === registrationNonce) {
            registrationNonce = undefined;
            onBridge(hint,ack.custody === true);
            return;
          }
        }
        if (!registrationNonce && raw === '{"type":"public_replica_capacity_v1"}') {
          onBridge(hint,true);
          return;
        }
        if (active >= 8 || !allow(Buffer.byteLength(raw))) throw new Error();
        const frame = parseRelayPrivateForwardV1(raw);
        if (!isRelayPrivateForwardActiveV1(frame, Date.now()) || frame.entryDescriptor.relayId !== hint.relayId ||
            frame.destination.relayId !== identity.did) throw new Error();
        active++;
        try {
          const response = await oneFrame('ws://127.0.0.1:' + backendPort, raw);
          const parsed = parsePrivateResponseV1(response);
          if (parsed.requestId !== frame.destination.requestId || parsed.destinationRelayId !== identity.did) throw new Error();
          if (ws.readyState === WebSocket.OPEN) ws.send(response);
        } finally { active--; }
      } catch { ws.terminate(); }
    });
  }
  async function refresh() {
    // Limit discovery work per round. Reachable links survive directory outages.
    const all = [...hints.values()];
    for (const hint of all.slice(0, 16)) {
      if (stopped) return;
      try {
        const catalog = await readBridgeCatalog(hint, (url, raw) => oneFrame(url, raw, observe));
        if (stopped) return;
        for (const peer of bridgeHints(catalog.peers)) remember(peer);
        connect({endpoint:hint.endpoint, relayId:catalog.entry.relayId});
      } catch { /* Another contact may still be reachable. */ }
    }
    if (stopped) return;
    try {
      const encoded = JSON.stringify({seeds, hints:[...hints.values()]});
      if (encoded !== savedText) {
        writeOperatorTextAtomic(cache, encoded, 65536);
        savedText = encoded;
      }
    } catch { /* Connected volunteers can keep serving during a storage outage. */ }
    const learned = hints.size > all.length;
    timer = setTimeout(() => void refresh(), learned ? 100 : (links.size ? 60000 : 15000) + Math.random()*5000);
    timer.unref();
  }
  void refresh();
  return () => { stopped = true; clearTimeout(timer); for (const ws of links.values()) ws.terminate(); };
}
