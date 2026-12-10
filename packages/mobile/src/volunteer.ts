import { loadVolunteerSchedule, volunteerRetry, VOLUNTEER_START_WINDOW_MS } from './volunteer-schedule';
import { decodeBase64, generateIdentity, type Identity } from '../../core/src/crypto';
import { createRelayContactHintV1, createRelayDescriptorV1, MAX_RELAY_DISCOVERY_FRAME_BYTES } from '../../core/src/relay-discovery';
import * as link from '../../core/src/relay-link';
import * as replica from '../../core/src/relay-replication';
import * as query from '../../core/src/relay-query';
import { isPublicationActive, type PublicationOperation } from '../../core/src/protocol-v2';
import { hammingSimilarity } from '../../core/src/lsh';
import type { openVault } from './vault';

// Reserve one slot per accepted publication, including its later withdrawal.
const slots = 128;
const slotBytes = 4096;
export interface VolunteerState { identity: Identity; records: PublicationOperation[] }

export function volunteerStore(vault: Pick<Awaited<ReturnType<typeof openVault>>, 'readVolunteer' | 'saveVolunteer'>, endpoint: string) {
  let state = vault.readVolunteer<VolunteerState>(endpoint);
  if (!state) {
    state = { identity: generateIdentity(), records: [] };
    vault.saveVolunteer(endpoint, state);
  }
  const store = state;
  function put(operation: PublicationOperation): {status: replica.RelayReplicaReceiptStatusV1; reason?: replica.RelayReplicaRejectionReasonV1} {
    const now = Date.now();
    const current = store.records.find(r => r.publicationId === operation.publicationId);
    if (operation.kind === 'publication') {
      if (!isPublicationActive(operation, now)) return {status:'rejected', reason:'expired'};
      if (operation.groupId !== 'public') return {status:'rejected', reason:'unsupported-group'};
    }
    if (current?.signature === operation.signature) return {status:'already-stored'};
    if (current?.kind === 'publication-tombstone') return {status:'rejected', reason:'terminal'};
    if (current && operation.kind === 'publication' && current.sequence >= operation.sequence)
      return {status:'rejected', reason:current.sequence === operation.sequence ? 'conflict' : 'stale'};
    const retained = store.records.filter(r => r.publicationId !== operation.publicationId &&
      (r.kind === 'publication-tombstone' || r.expiresAt > now));
    if (retained.length >= slots || new TextEncoder().encode(JSON.stringify(operation)).length > slotBytes)
      return {status:'rejected', reason:'capacity-exhausted'};
    const records = [...retained, operation];
    try { vault.saveVolunteer(endpoint, { identity: store.identity, records }); }
    catch { return {status:'rejected', reason:'persistence-failed'}; }
    store.records = records;
    return {status:'stored'};
  }
  return {state:store, put};
}

type Store = ReturnType<typeof volunteerStore> & { commit?: () => Promise<void> };
function respond(raw: string, peer: string, store: Store) {
  const { identity, records } = store.state;
  const now = Date.now();
  function present(receipt: replica.RelayReplicaReceiptV1) {
    return records.some(r => r.signature === receipt.operationSignature && (r.kind === 'publication-tombstone' || r.expiresAt > now));
  }
  const { type, request } = JSON.parse(raw);
  if (request?.senderRelayId !== peer || (type !== replica.RELAY_REPLICA_PUT_FRAME_TYPE && request.targetRelayId !== identity.did))
    throw new Error('Unbound request');
  switch (type) {
    case replica.RELAY_REPLICA_PUT_FRAME_TYPE:
      if (!replica.isRelayReplicaPutActiveV1(request, now)) break;
      return replica.createRelayReplicaReceiptFrameV1(replica.createRelayReplicaReceiptV1(request, identity, store.put(request.operation), now));
    case replica.RELAY_REPLICA_INVENTORY_BATCH_REQUEST_FRAME_TYPE:
      if (!replica.isRelayReplicaInventoryBatchRequestActiveV1(request, now)) break;
      return replica.createRelayReplicaInventoryBatchResponseFrameV1(replica.createRelayReplicaInventoryBatchResponseV1(request, identity, {
        status:'inventory', present:request.receipts.map(present),
      }, now));
    case replica.RELAY_REPLICA_INVENTORY_REQUEST_FRAME_TYPE:
      if (!replica.isRelayReplicaInventoryRequestActiveV1(request, now)) break;
      return replica.createRelayReplicaInventoryResponseFrameV1(replica.createRelayReplicaInventoryResponseV1(request, identity, {
        status:present(request.receipt) ? 'present' : 'missing',
      }, now));
    case replica.RELAY_REPLICA_RECONCILIATION_REQUEST_FRAME_TYPE: {
      if (!replica.isRelayReplicaReconciliationRequestActiveV1(request, now)) break;
      const operation = records.find(r => r.publicationId === request.receipt.publicationId &&
        (r.kind === 'publication-tombstone' || isPublicationActive(r, now)));
      return replica.createRelayReplicaReconciliationResponseFrameV1(replica.createRelayReplicaReconciliationResponseV1(request, identity,
        operation ? {status:'operation', operation} : {status:'missing'}, now));
    }
    case query.RELAY_QUERY_REQUEST_FRAME_TYPE: {
      if (!query.isRelayQueryRequestActiveV1(request, now)) break;
      const search = request.search;
      const fingerprint = decodeBase64(search.fingerprint.value);
      const results = records.flatMap(r => {
        if (r.kind !== 'publication' || !isPublicationActive(r, now) || r.groupId !== search.groupId ||
            r.itemType === search.itemType || r.fingerprint.bits !== search.fingerprint.bits ||
            r.fingerprint.epoch !== search.fingerprint.epoch || r.fingerprint.algorithm !== search.fingerprint.algorithm) return [];
        const similarity = hammingSimilarity(fingerprint, decodeBase64(r.fingerprint.value));
        return similarity < Math.max(.70, search.threshold) ? [] : [{publicationId:r.publicationId, itemType:r.itemType, similarity}];
      }).sort((a,b) => b.similarity - a.similarity || a.publicationId.localeCompare(b.publicationId)).slice(0, search.k);
      return query.createRelayQueryResponseFrameV1(query.createRelayQueryResponseV1(request, identity, 'ok', results, now));
    }
  }
  throw new Error('Unsupported or invalid relay request');
}

// A phone opens an outbound link; the controller can place records and query
// the signed copies over this same socket without dialing the handset.
export function runVolunteer(address: string, store: Store, status: (message: string) => void,
  startWindowMs = VOLUNTEER_START_WINDOW_MS, scheduledGrant = false) {
  const { endpoint } = createRelayContactHintV1('configured', address);
  let stopped = false;
  let pending = Promise.resolve();
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout>;
  const key = 'resonance-volunteer-schedule:' + endpoint;
  let schedule = loadVolunteerSchedule(key);
  function persist() {
    try { localStorage.setItem(key, JSON.stringify(schedule)); } catch { /* Still enforce it for this session. */ }
  }
  function arm() {
    timer = setTimeout(start, Math.max(0, schedule.nextAt - Date.now()));
  }
  function reconnect(event: Pick<CloseEvent, 'code' | 'reason'>) {
    if (stopped) return;
    schedule = volunteerRetry(schedule.failures, event);
    persist();
    status('Waiting to reconnect');
    arm();
  }
  function start() {
    if (stopped) return;
    const now = Date.now();
    const {identity, records} = store.state;
    const descriptor = createRelayDescriptorV1({
      sequence:now, issuedAt:now, expiresAt:now + 300000, endpoints:[], reachability:'outbound-only', supportedGroups:['public'],
      storage:{capacityBytes:slots * slotBytes, availableBytes:(slots - records.filter(r=>r.kind === 'publication-tombstone' || r.expiresAt > now).length)*slotBytes},
      capabilities:{storesPublications:true, storesMailboxes:false, answersQueries:true, forwardsQueries:false, replicaExchange:true},
    }, identity);
    let open: ReturnType<typeof link.createRelayLinkOpenV1> | undefined;
    let ws: WebSocket;
    try { ws = new WebSocket(endpoint); }
    catch { reconnect({ code: 0, reason: '' }); return; }
    socket = ws;
    let peer = '';
    let deadline = now + 15000;
    let windowEnd = now + 60000;
    let count = 0;
    status('Connecting');
    timer = setTimeout(() => ws.close(), 15000);
    ws.onopen = () => { if (!stopped) ws.send(link.serializeRelayLinkChallengeRequestV1()); };
    ws.onmessage = event => {
      if (stopped || ws.readyState !== WebSocket.OPEN) return;
      try {
        if (Date.now() >= deadline || typeof event.data !== 'string' || event.data.length > MAX_RELAY_DISCOVERY_FRAME_BYTES) throw new Error();
        if (!open) {
          const issuedAt = Date.now();
          const challenge = link.parseRelayLinkChallengeV1(event.data, issuedAt);
          deadline = Math.min(deadline, challenge.expiresAt);
          open = link.createRelayLinkOpenV1(descriptor, identity, challenge.nonce, issuedAt, deadline, endpoint);
          ws.send(link.serializeRelayLinkOpenFrameV1(link.createRelayLinkOpenFrameV1(open)));
          return;
        }
        if (!peer) {
          const {response} = link.parseRelayLinkAcceptFrameV1(event.data);
          const remote = response.responderDescriptor;
          if (!link.isRelayLinkAcceptActiveV1(response, open, Date.now()) || remote.reachability !== 'direct' ||
              !remote.endpoints.includes(endpoint) || !remote.capabilities.replicaExchange) throw new Error();
          peer = remote.relayId;
          deadline = Math.min(descriptor.expiresAt, remote.expiresAt);
          clearTimeout(timer);
          timer = setTimeout(() => ws.close(), deadline - Date.now());
          schedule = { nextAt: 0, failures: 0 };
          persist();
          status('Available to help');
          return;
        }
        if (Date.now() >= windowEnd) { count = 0; windowEnd = Date.now() + 60000; }
        if (++count > 120) throw new Error();
        const raw = event.data;
        pending = pending.then(async () => {
          if (stopped || ws !== socket || ws.readyState !== WebSocket.OPEN) return;
          const previous = store.state.records;
          let reply: ReturnType<typeof respond>;
          try {
            if (Date.now() >= deadline) throw new Error();
            reply = respond(raw, peer, store);
            if (store.commit) await store.commit();
          } catch {
            store.state.records = previous;
            ws.close(4000, 'invalid_or_unavailable');
            return;
          }
          if (!stopped && ws.readyState === WebSocket.OPEN) {
            try { ws.send(JSON.stringify(reply)); } catch { ws.close(); }
          }
        });
      } catch { ws.close(4000, 'invalid_or_unavailable'); }
    };
    ws.onclose = event => {
      clearTimeout(timer);
      reconnect(event);
    };
  }
  if (!schedule.nextAt || (scheduledGrant && !schedule.failures)) {
    schedule.nextAt = Date.now() + Math.floor(Math.random() * startWindowMs);
    persist();
  } else if (schedule.nextAt <= Date.now()) {
    // When many phones resume after a missed slot, disperse the catch-up wave.
    schedule.nextAt = Date.now() + Math.floor(Math.random() * Math.min(5000, startWindowMs));
    persist();
  }
  status('Waiting for a volunteer slot');
  if (scheduledGrant && schedule.nextAt <= Date.now()) start();
  else arm();
  return () => { stopped = true; clearTimeout(timer); socket?.close(); return pending; };
}
