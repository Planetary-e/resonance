/** One endpoint of the #63 field procedure. Only the aggregate JSON goes to stdout. */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { DB_FILENAME, deriveStoreKey, IDENTITY_FILENAME } from '../src/config.js';
import { createIdentityManager } from '../src/identity.js';
import { validateIceConfig, type IceConfig } from '../src/ice-signaling.js';
import { createPairwiseChannelManagerV2 } from '../src/pairwise-channel-v2.js';
import { createRelayClient } from '../src/relay-client.js';
import { openStoreAsync, type StoredPairwiseMessage } from '../src/store.js';

type Route = 'udp' | 'turn' | 'relay-bridged';
type Role = 'A' | 'B';
interface Settings {
  profile: string;
  password: string;
  channelId: string;
  relay: string;
  ice: IceConfig;
  allowAddressDisclosure: boolean;
}
const scenarios = ['loopback', 'home', 'mobile-cgnat', 'udp-blocked', 'handover', 'independent-turn'];
const report = {
  scenario: 'unknown', role: 'unknown', attempts: 1, successes: 0,
  turnConfigured: false, consentActive: false, reopened: false, closed: false,
  connections: [] as { route: Route; connectMs: number }[],
  sends: [] as { sequence: number; route: Route; receipt: 'peer' | 'deposit'; receiptMs: number }[],
  inbound: [] as { sequence: number; deliveryMs: number; via: 'ice' | 'mailbox' }[],
  directFailures: 0, relayFailures: 0, failure: 'configuration' as string | null,
};

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('check failed');
}

function verifyHistory(messages: StoredPairwiseMessage[], role: Role, rounds: number, closed: boolean) {
  check(new Set(messages.map(m => m.messageId)).size === messages.length);
  check(messages.length === 2 * rounds + Number(closed));
  for (const sender of ['A', 'B']) {
    const rows = messages.filter(m => m.direction === (role === sender ? 'sent' : 'received'));
    check(rows.length === rounds + Number(closed && sender === 'A'));
    for (const [sequence, m] of rows.entries()) {
      check(m.sequence === sequence);
      if (sequence === rounds) check(m.kind === 'close' && !m.content);
      else check(m.kind === 'disclosure' && m.content?.level === 'general'
        && m.content.text === `probe-${sender}-${sequence}`);
    }
  }
}

async function run() {
  const [side, scenario, file] = process.argv.slice(2);
  check((side === 'A' || side === 'B') && scenarios.includes(scenario) && file);
  const role: Role = side;
  report.role = role;
  report.scenario = scenario;
  if (process.platform !== 'win32') check(((await stat(file)).mode & 0o077) === 0);
  const settings: Settings = JSON.parse(await readFile(file, 'utf8'));
  const { profile, password, channelId: id, relay, ice } = settings;
  // A private-route configuration must never silently become a direct one.
  check(Object.keys(settings).every(k => ['profile', 'password', 'channelId', 'relay', 'ice', 'allowAddressDisclosure'].includes(k)));
  check(settings.allowAddressDisclosure === true && typeof id === 'string' && id && profile && password);
  validateIceConfig(ice);
  const local = scenario === 'loopback';
  const url = new URL(relay);
  check(!url.username && !url.password && !url.hash && !url.search);
  check(local ? url.protocol === 'ws:' && url.hostname === '127.0.0.1' && ice.stun.host === '127.0.0.1'
    : url.protocol === 'wss:' && !ice.stun.host.startsWith('127.') && !ice.turn?.host.startsWith('127.'));
  report.turnConfigured = Boolean(ice.turn);
  check(scenario !== 'independent-turn' || ice.turn);
  report.failure = 'profile';
  const identity = await createIdentityManager(join(profile, IDENTITY_FILENAME)).load(password);
  const input = createInterface({ input: process.stdin, output: process.stderr, terminal: false });
  async function barrier(name: string) {
    report.failure = 'operator';
    const cancel = new AbortController();
    const abort = () => cancel.abort();
    input.once('close', abort);
    try {
      const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(120_000)]);
      check(await input.question(`${name} (both ready? type go)\n`, { signal }) === 'go');
    } finally {
      input.off('close', abort);
    }
  }

  async function session(start: 0 | 2) {
    report.failure = 'store';
    const store = await openStoreAsync(join(profile, DB_FILENAME), deriveStoreKey(identity));
    // Observe the actual durable commit on both paths, before the receiver acknowledges.
    const commit = store.commitPairwiseInbound.bind(store);
    store.commitPairwiseInbound = (...args) => {
      commit(...args);
      const message = args[1];
      report.inbound.push({ sequence: message.sequence, via: 'mailbox', deliveryMs: Date.now() - Date.parse(message.createdAt) });
    };
    const client = createRelayClient({ relayUrl: relay, identity });
    const manager = createPairwiseChannelManagerV2(store, client);
    function verify(rounds: number, closed = false) {
      report.failure = 'history';
      const channel = manager.getByChannelId(id);
      check(channel && channel.accept && !channel.pendingOutbound && manager.list().length === 1);
      check(channel.status === (closed ? 'closed' : 'active'));
      check(channel.nextOutboundSequence === rounds + Number(closed && role === 'A'));
      check(channel.lastInboundSequence === rounds - 1 + Number(closed && role === 'B'));
      verifyHistory(manager.listMessages(id), role, rounds, closed);
      check(report.inbound.length === channel.lastInboundSequence + 1);
      check(report.inbound.every((entry, i) => entry.sequence === i));
    }
    try {
      verify(start);
      report.consentActive = true;
      if (start) report.reopened = true;
      const scope = { publicationIds: [], relationshipIds: [manager.getByChannelId(id)!.localKeys.relationshipId], receiveOnly: true };
      report.failure = 'startup-sync';
      await manager.syncMailboxes(scope);
      verify(start);
      report.failure = 'connect';
      const began = performance.now();
      // A lost direct ACK can make the sender report a deposit even when
      // the original commit arrived over ICE. Preserve both observations.
      let wakeReceiver: (() => void) | undefined;
      const path = await manager.openDirect(id, ice, message => {
        const entry = report.inbound.at(-1);
        if (entry?.sequence === message.sequence) {
          entry.via = 'ice';
          wakeReceiver?.();
        }
      });
      report.connections.push({ route: path, connectMs: Math.round(performance.now() - began) });
      await barrier(start ? 'reconnected' : 'connected');

      async function send(sequence: number) {
        report.failure = 'send';
        if (sequence === 3) await manager.close(id);
        else await manager.sendDisclosure(id, `probe-${role}-${sequence}`, 'general');
        const quality = manager.getTransportQuality(id);
        check(quality?.lastMode && !manager.getByChannelId(id)?.pendingOutbound);
        const direct = quality.lastMode === 'direct';
        const elapsed = direct ? quality.lastDirectRttMs : quality.lastRelayRttMs;
        check(elapsed !== null && (!direct || path !== 'relay-bridged'));
        report.sends.push({ sequence, route: direct ? path : 'relay-bridged',
          receipt: direct ? 'peer' : 'deposit', receiptMs: Math.round(elapsed) });
      }
      async function receive(sequence: number) {
        report.failure = 'receive';
        const deadline = performance.now() + 40_000;
        for (let poll = 0; report.inbound.length <= sequence; poll++) {
          check(poll < 20 && performance.now() < deadline);
          // Wake on a committed ICE message. Sleeping the whole polling interval can
          // make both peers query an offline relay while a direct reply is in flight.
          await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, 1500);
            wakeReceiver = () => { clearTimeout(timer); resolve(); };
          });
          wakeReceiver = undefined;
          if (report.inbound.length <= sequence) await manager.syncMailboxes(scope);
        }
        check(report.inbound[sequence].sequence === sequence);
      }
      for (let i: number = start; i < (start ? 3 : 2); i++) {
        if (i === 1) await barrier('change-network-if-planned');
        if (role === 'A') await send(i);
        await receive(i);
        if (role === 'B') await send(i);
        verify(i + 1);
      }
      if (!start) {
        await barrier('restart');
        return;
      }
      await barrier('close');
      if (role === 'A') await send(3);
      else {
        await receive(3);
        await delay(2200); // Keep the receiver live through a lost close ACK.
      }
      report.failure = 'drain';
      await manager.syncMailboxes(scope);
      check((await manager.syncMailboxes(scope)).channelOperationsProcessed === 0);
      verify(3, true);
      report.closed = true;
    } finally {
      const quality = manager.getTransportQuality(id);
      report.directFailures += quality?.directFailures ?? 0;
      report.relayFailures += quality?.relayFailures ?? 0;
      manager.disconnectDirect(id);
      client.disconnect();
      store.close();
    }
  }
  try {
    await session(0);
    await session(2);
    report.failure = 'clock';
    check(report.inbound.every(m => Number.isFinite(m.deliveryMs) && m.deliveryMs >= 0));
    report.failure = 'route';
    if (scenario === 'udp-blocked') check(report.connections.every(c => c.route === 'relay-bridged'));
    if (scenario === 'independent-turn') check(report.sends.some(m => m.route === 'turn'));
    report.successes = 1;
    report.failure = null;
  } finally {
    input.close();
    identity.secretKey.fill(0);
  }
}

try { await run(); }
catch { process.exitCode = 1; } // Never echo exception text, URLs, paths or private input.
console.log(JSON.stringify(report));
