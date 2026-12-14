/** One disposable ICE agent. No access to channel keys, store, or identity. */
import { randomBytes } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';
import { Candidate, Connection, candidateFoundation, candidatePriority, methods, parseMessage, type Protocol } from 'werift-ice';
import type { IceConfig, IceDescription } from './ice-signaling.js';

const port = parentPort!;
const { config, controlling }: { config: IceConfig; controlling: boolean } = workerData;
const { stun, turn } = config;
const loopback = stun.host === '127.0.0.1';
let remote: IceDescription | undefined;
const ice: Connection = new Connection(controlling, {
  useIpv4: !loopback, useIpv6: false, useTcp: false,
  ...(loopback && { additionalHostAddresses: ['127.0.0.1'], interfaceAddresses: { udp4: '127.0.0.1' } }),
  stunServer: [stun.host, stun.port],
  ...(turn && {
    turnServer: [turn.host, turn.port] as const, turnUsername: turn.username, turnPassword: turn.password,
  }),
});

// In werift-ice 0.2.3 filterStunResponse runs *after* ICE role conflict handling.
// Gate both UDP and TURN request events before the agent sees them. Keep this
// instance-local adapter pinned and fail closed if the attachment point changes.
const agent = ice as unknown as { ensureProtocol(protocol: Protocol): void };
const attach = agent.ensureProtocol.bind(ice);
agent.ensureProtocol = protocol => {
  const requests = protocol.onRequestReceived;
  const deliver = requests.execute;
  requests.execute = (_message, address, bytes) => {
    const [host, number] = address;
    if (!remote || !remote.candidates.some(c => c.host === host) || number < 1024 || bytes.length > 1200) return;
    const verified = parseMessage(bytes, Buffer.from(ice.localPassword));
    if (!verified || verified.messageMethod !== methods.BINDING
      || verified.getAttributeValue('USERNAME') !== ice.localUsername + ':' + remote.username
      || verified.attributesKeys.includes(controlling ? 'ICE-CONTROLLING' : 'ICE-CONTROLLED')
      || !verified.attributesKeys.includes(controlling ? 'ICE-CONTROLLED' : 'ICE-CONTROLLING')
      || verified.attributesKeys.slice(-2).join() !== 'MESSAGE-INTEGRITY,FINGERPRINT'
      || !verified.bytes.equals(bytes)) return;
    deliver(verified, address, bytes);
  };
  attach(protocol);
};
ice.localUsername = randomBytes(16).toString('hex');
ice.localPassword = randomBytes(24).toString('hex');
ice.userHistory = { [ice.localUsername]: ice.localPassword };
ice.stateChanged.subscribe(state => {
  if (state === 'failed' || state === 'disconnected' || state === 'closed') port.postMessage({ failed: true });
});
ice.onData.subscribe(packet => {
  if (ice.nominated && packet.length <= 1200 && packet[0] === 0x80) port.postMessage({ packet });
});

await ice.gatherCandidates();
const candidates = ice.localCandidates
  .filter(c => c.type === 'srflx' || c.type === 'relay')
  .map(({ host, port, type }) => ({ host, port, type }));
port.postMessage({ description: { username: ice.localUsername, password: ice.localPassword, candidates } });

port.on('message', async (event: { remote?: IceDescription; packet?: Uint8Array; expiresAt?: number }) => {
  if (event.remote && !remote) {
    remote = event.remote;
    ice.setRemoteParams({ usernameFragment: remote.username, password: remote.password, iceLite: false });
    for (const { host, port, type } of remote.candidates) {
      await ice.addRemoteCandidate(new Candidate(candidateFoundation(type, 'udp', host), 1, 'udp',
        candidatePriority(type), host, port, type));
    }
    await ice.addRemoteCandidate(undefined);
    await ice.connect();
    const pair = ice.nominated!;
    port.postMessage({ path: pair.localCandidate.type === 'relay' || pair.remoteCandidate.type === 'relay'
      ? 'turn' : 'udp' });
  } else if (event.packet && (event.expiresAt === undefined || Date.now() < event.expiresAt)) {
    await ice.send(Buffer.from(event.packet));
  }
});
