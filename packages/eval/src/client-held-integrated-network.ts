import { loadNativeSocketSampler, observeSocketDisposition, type NativeSocketSampler, type SocketDisposition } from './native-socket-disposition.js';
import { createServer, Socket, type Server } from 'node:net';
import { clientHeldDiagnosticDigestKey, classifyPreUpgrade, occurrenceDigest, emptyOccurrences, type ClientHeldSemanticEvent, type DiagnosticSocketTuple } from '@resonance/core';

export interface IntegratedEdgeConnection {
  connectionId: number;
  observedAtMicros: number;
  closedAtMicros: number | null;
  clientBytesRead: number;
  clientBytesWritten: number;
  authoritativeBytes: number;
  backendConnected: boolean;
  complete: boolean;
  protocolLifetimes?: { clock: 'node-hrtime-same-host';
    front: { connectedMicros: number; closedMicros: number | null };
    back: { connectedMicros: number | null; closedMicros: number | null } };
  nativeDisposition?: { front: SocketDisposition; back: SocketDisposition };
  backendBytesRead?: number;
  backendBytesWritten?: number;
  backendConnectedAtMicros?: number;
  clientTuple: DiagnosticSocketTuple;
  relayTuple: DiagnosticSocketTuple | null;
  lifecycle: {
    acceptedBytes: number;
    backendConnectedBytes: number | null;
    closedBytes: number | null;
  };
}

interface IntegratedNetworkSummaryRun {
  evaluation: { networkCoveragePass?: unknown };
  network: { coverageMismatches?: unknown; totalPhysicalBytes?: unknown };
  operations: { good?: unknown };
}

export function summarizeIntegratedNetwork(runs: IntegratedNetworkSummaryRun[], maximumBytesPerGoodOperation: number) {
  const individuallyValid = runs.every(run => run.evaluation.networkCoveragePass === true
    && Array.isArray(run.network.coverageMismatches) && run.network.coverageMismatches.length === 0
    && isNonnegativeSafeInteger(run.network.totalPhysicalBytes)
    && isPositiveSafeInteger(run.operations.good));
  const bytes = individuallyValid
    ? runs.reduce((sum, run) => sum + (run.network.totalPhysicalBytes as number), 0)
    : null;
  const good = individuallyValid
    ? runs.reduce((sum, run) => sum + (run.operations.good as number), 0)
    : null;
  const valid = individuallyValid && isNonnegativeSafeInteger(bytes) && isPositiveSafeInteger(good);
  const bytesPerGoodOperation = valid && bytes !== null && good !== null ? bytes / good : null;
  return {
    valid,
    physicalNetworkBytes: valid ? bytes : null,
    bytesPerGoodOperation,
    networkPass: bytesPerGoodOperation !== null && bytesPerGoodOperation <= maximumBytesPerGoodOperation,
  };
}

function isNonnegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveSafeInteger(value: unknown): value is number {
  return isNonnegativeSafeInteger(value) && value > 0;
}

type FrontFrame = Pick<ClientHeldSemanticEvent, 'observerRole' | 'observerId' | 'phase' | 'direction' |
  'exchangeDigest' | 'frameDigest' | 'frameKind' | 'observedAtMicros' | 'operationKind' | 'outcome' | 'terminal'>;

/** Export diagnostic intervals only when both independent endpoints saw the exact
 * request and response. Unfinished and unmatched requests remain in the denominator. */
export function measureIntegratedFrontendDemand(
  desktops: ReadonlyArray<readonly FrontFrame[]>,
  relays: ReadonlyArray<{ relayIndex: number; isEntry: boolean; events: readonly FrontFrame[] }>,
) {
  type Observation = { slot: number; event: FrontFrame };
  const observations = new Map<string, { desktop: Observation[]; entry: Observation[]; destination: Observation[] }>();
  function add(slot: number, event: FrontFrame, side: 'desktop' | 'entry' | 'destination') {
    if (event.frameKind !== 'raw') return;
    if (side === 'desktop') {
      if (event.observerRole !== 'desktop-client' || event.phase !== 'private-entry-request') return;
    } else if (event.observerRole !== 'relay-inbound'
      || (event.phase !== (side === 'entry' ? 'private-entry-request' : 'destination-forward') && event.phase !== 'application-response')) return;
    let group = observations.get(event.exchangeDigest);
    if (!group) observations.set(event.exchangeDigest, group = { desktop: [], entry: [], destination: [] });
    group[side].push({ slot, event });
  }
  const terminals = new Map<number, Map<string, FrontFrame[]>>();
  desktops.forEach((events, slot) => {
    const byObserver = new Map<string, FrontFrame[]>();
    terminals.set(slot, byObserver);
    for (const event of events) {
      add(slot, event, 'desktop');
      if (event.observerRole === 'desktop-client' && event.frameKind === 'terminal' && event.terminal) {
        const previous = byObserver.get(event.observerId) ?? [];
        previous.push(event); byObserver.set(event.observerId, previous);
      }
    }
  });
  relays.forEach(({ relayIndex, isEntry, events }) => events.forEach(event => add(relayIndex, event, isEntry ? 'entry' : 'destination')));
  const rows: { sentUs: number; receivedUs: number; desktopSlot: number; entrySlot: number;
    destinationSlot: number | null; authenticatedUs: number | null; operationKind: FrontFrame['operationKind'] }[] = [];
  let incomplete = 0;
  let inconsistent = 0;
  let unverifiedDestination = 0;
  for (const [digest, group] of observations) {
    const sends = group.desktop.filter(row => row.event.direction === 'client_to_relay');
    const replies = group.desktop.filter(row => row.event.direction === 'relay_to_client');
    const receives = group.entry.filter(row => row.event.direction === 'client_to_relay');
    const returns = group.entry.filter(row => row.event.direction === 'relay_to_client');
    const parts = [sends, replies, receives, returns];
    if (!digest || group.desktop.length + group.entry.length !== parts.reduce((total, part) => total + part.length, 0)
      || parts.some(matches => matches.length > 1)) {
      inconsistent++;
      continue;
    }
    if (parts.some(matches => !matches.length)) { incomplete++; continue; }
    const [sent, answered, accepted, returned] = parts.map(matches => matches[0]);
    if (sent.slot !== answered.slot || accepted.slot !== returned.slot
      || sent.event.observerId !== answered.event.observerId || accepted.event.observerId !== returned.event.observerId
      || !sent.event.frameDigest || !answered.event.frameDigest
      || sent.event.frameDigest !== accepted.event.frameDigest || answered.event.frameDigest !== returned.event.frameDigest
      || accepted.event.phase !== 'private-entry-request' || returned.event.phase !== 'application-response'
      || !parts.every(([{ event }]) => Number.isSafeInteger(event.observedAtMicros) && event.observedAtMicros >= 0)
      || sent.event.observedAtMicros > answered.event.observedAtMicros || accepted.event.observedAtMicros > returned.event.observedAtMicros) {
      inconsistent++; continue;
    }
    const forwarded = group.destination.filter(row => row.event.direction === 'client_to_relay' && row.event.phase === 'destination-forward');
    const responded = group.destination.filter(row => row.event.direction === 'relay_to_client' && row.event.phase === 'application-response');
    let destinationSlot = null;
    if (group.destination.length === 2 && forwarded.length === 1 && responded.length === 1
      && forwarded[0].slot === responded[0].slot && forwarded[0].slot !== accepted.slot
      && forwarded[0].event.observerId === responded[0].event.observerId
      && responded[0].event.frameDigest === answered.event.frameDigest
      && Number.isSafeInteger(forwarded[0].event.observedAtMicros) && forwarded[0].event.observedAtMicros >= 0
      && Number.isSafeInteger(responded[0].event.observedAtMicros)
      && forwarded[0].event.observedAtMicros <= responded[0].event.observedAtMicros) {
      destinationSlot = forwarded[0].slot;
    } else unverifiedDestination++;
    const terminal = terminals.get(sent.slot)?.get(sent.event.observerId) ?? [];
    const authenticatedUs = terminal.length === 1 && terminal[0].exchangeDigest === digest && terminal[0].outcome === 'accepted'
      && Number.isSafeInteger(terminal[0].observedAtMicros) && terminal[0].observedAtMicros >= answered.event.observedAtMicros
      ? terminal[0].observedAtMicros : null;
    rows.push({ authenticatedUs, destinationSlot, sentUs: sent.event.observedAtMicros, receivedUs: answered.event.observedAtMicros,
      desktopSlot: sent.slot, entrySlot: accepted.slot, operationKind: sent.event.operationKind });
  }
  rows.sort((a, b) => a.sentUs - b.sentUs);
  const origin = rows[0]?.sentUs ?? 0;
  for (const row of rows) {
    row.sentUs -= origin; row.receivedUs -= origin;
    if (row.authenticatedUs !== null) row.authenticatedUs -= origin;
  }
  return { observedExchanges: observations.size, incomplete, inconsistent, unverifiedDestination, rows };
}

export interface IntegratedSemanticEdge {
  relayIndex: number;
  complete: boolean;
  coverageMismatches: unknown[];
  connections: IntegratedEdgeConnection[];
}

export function reconcileIntegratedSemanticLedger(
  edges: readonly IntegratedSemanticEdge[],
  events: readonly ClientHeldSemanticEvent[],
  digestKey = clientHeldDiagnosticDigestKey(),
) {
  const failures: Array<Record<string, unknown>> = [];
  const physical = new Map<string, { edge: IntegratedSemanticEdge; connection: IntegratedEdgeConnection }>();
  const byTuple = new Map<string, Array<{ edge: IntegratedSemanticEdge; connection: IntegratedEdgeConnection }>>();
  for (const edge of edges) {
    if (edge.complete !== true || !Array.isArray(edge.coverageMismatches) || edge.coverageMismatches.length) {
      failures.push({ reason: 'coverage_mismatch', relayIndex: edge.relayIndex });
    }
    for (const connection of edge.connections) {
      const key = `${edge.relayIndex}:${connection.connectionId}`;
      if (physical.has(key)) failures.push({ reason: 'duplicate_connection', connection: key });
      else physical.set(key, { edge, connection });
      for (const tuple of [connection.clientTuple, connection.relayTuple]) {
        if (!tuple) continue;
        const tupleKey = diagnosticTupleKey(tuple);
        const candidates = byTuple.get(tupleKey) ?? [];
        candidates.push({ edge, connection });
        byTuple.set(tupleKey, candidates);
      }
    }
  }

  // Bind pre-upgrade observers from their independently captured socket lifetimes.
  // Wall-clock emission after close cannot identify a reused tuple.
  const protocolBindings = new Map<string, Array<{ edge: IntegratedSemanticEdge; connection: IntegratedEdgeConnection }>>();
  for (const event of events) {
    if (event.frameKind !== 'lifecycle' || !event.transportLifecycle?.protocol
      || event.transportLifecycle.protocol.webSocketEstablished) continue;
    const candidates = (byTuple.get(diagnosticTupleKey(event.socket)) ?? []).filter(({ connection }) => endpointProtocolMatches(event, connection));
    const previous = protocolBindings.get(event.observerId);
    // Duplicate lifecycle observers must never turn an ambiguous selection into a unique one.
    protocolBindings.set(event.observerId, previous ? [...previous, ...candidates] : candidates);
  }
  const matched = new Map<string, ClientHeldSemanticEvent[]>();
  const eventIds = new Set<string>();
  const observerSequences = new Map<string, number[]>();
  const observerRawCounts = new Map<string, number>();
  const lifecycleEvents = new Map<string, ClientHeldSemanticEvent>();
  const terminalOutcomes = new Map<string, ClientHeldSemanticEvent['outcome']>();
  const innerMeasurements = new Map<string, ClientHeldSemanticEvent[]>();
  const eventConnections = new Map<ClientHeldSemanticEvent, string>();
  const establishedObservers = new Map<string, { connection: string; tuple: string; exchanges: Set<string> }>();
  for (const event of events) {
    const eventId = `${event.observerId}:${event.sequence}`;
    if (eventIds.has(eventId)) failures.push({ reason: 'duplicate_event', eventId });
    eventIds.add(eventId);
    const sequences = observerSequences.get(event.observerId) ?? [];
    sequences.push(event.sequence);
    observerSequences.set(event.observerId, sequences);
    if (event.frameKind === 'raw') observerRawCounts.set(event.observerId, (observerRawCounts.get(event.observerId) ?? 0) + 1);
    if (event.terminal === true) {
      const previous = terminalOutcomes.get(event.exchangeDigest);
      if (previous && previous !== event.outcome) failures.push({ reason: 'conflicting_terminal_outcome', eventId });
      terminalOutcomes.set(event.exchangeDigest, event.outcome);
    }
    if (event.frameKind === 'lifecycle') {
      if (lifecycleEvents.has(event.observerId)) failures.push({ reason: 'duplicate_lifecycle', eventId });
      lifecycleEvents.set(event.observerId, event);
    }
    if (event.frameKind === 'inner') {
      const key = `${event.exchangeDigest}:${event.innerLayer ?? 'missing'}:${event.phase}`;
      const entries = innerMeasurements.get(key) ?? [];
      entries.push(event);
      innerMeasurements.set(key, entries);
    }
    if (event.operationKind === 'unknown' || event.phase === 'unknown') {
      failures.push({ reason: 'unknown_semantic_label', eventId });
    }
    if (!isNonnegativeSafeInteger(event.frameBytes)
      || !Object.values(event.costs).every(isNonnegativeSafeInteger)) {
      failures.push({ reason: 'invalid_semantic_cost', eventId });
      continue;
    }
    const established = establishedObservers.get(event.observerId);
    if ((event.frameKind === 'terminal' || event.frameKind === 'inner' || event.frameKind === 'lifecycle') && established
      && established.tuple === diagnosticTupleKey(event.socket)
      && (event.frameKind === 'lifecycle' || established.exchanges.has(event.exchangeDigest))) {
      const entries = matched.get(established.connection)!;
      entries.push(event); eventConnections.set(event, established.connection); continue;
    }
    const bound = protocolBindings.get(event.observerId);
    const candidates = bound !== undefined ? bound.filter(({ connection }) => protocolTupleSide(event, connection) !== undefined)
      : (byTuple.get(diagnosticTupleKey(event.socket)) ?? []).filter(({ connection }) => (
      event.observedAtMicros >= connection.observedAtMicros
      && (connection.closedAtMicros === null || event.observedAtMicros <= connection.closedAtMicros)
    ));
    if (candidates.length !== 1) {
      failures.push({
        reason: candidates.length === 0 ? 'missing_connection' : 'ambiguous_connection',
        eventId,
      });
      continue;
    }
    const key = `${candidates[0].edge.relayIndex}:${candidates[0].connection.connectionId}`;
    const entries = matched.get(key) ?? [];
    entries.push(event);
    matched.set(key, entries);
    eventConnections.set(event, key);
    if (event.frameKind === 'raw') {
      if (established && established.connection !== key) failures.push({ reason: 'observer_connection_changed', eventId });
      const record = established ?? { connection: key, tuple: diagnosticTupleKey(event.socket), exchanges: new Set<string>() };
      record.exchanges.add(event.exchangeDigest); establishedObservers.set(event.observerId, record);
    }
  }
  for (const [observerId, sequences] of observerSequences) {
    sequences.sort((first, second) => first - second);
    if (sequences[0] !== 1 || sequences.some((value, index) => index > 0 && value !== sequences[index - 1] + 1)) {
      failures.push({ reason: 'observer_sequence_gap', observerId });
    }
  }
  const preUpgradeConnections = new Map<string, string>();
  const preUpgradeObservers = new Set<string>();
  for (const [connectionKey, connectionEvents] of matched) {
    const lifecycles = connectionEvents.filter(event => event.frameKind === 'lifecycle');
    const clients = lifecycles.filter(event => event.transportLifecycle?.protocol?.source === 'client-http-request'
      && ['desktop-client', 'relay-outbound'].includes(event.observerRole));
    const relays = lifecycles.filter(event => event.transportLifecycle?.protocol?.source === 'relay-http-server'
      && event.observerRole === 'relay-inbound');
    if (clients.length !== 1 || relays.length !== 1 || lifecycles.length !== 2) continue;
    const pair = [clients[0], relays[0]];
    if (pair.some(event => !endpointProtocolMatches(event, physical.get(connectionKey)!.connection))) continue;
    if (connectionEvents.some(event => event.frameKind === 'raw' || event.frameKind === 'inner'
      || event.frameBytes !== 0 || Object.values(event.costs).some(value => value !== 0)
      || event.frameKind === 'terminal' && !['unknown', 'error', 'cancelled', 'rejected'].includes(event.outcome))) continue;
    if (pair.some(event => {
      const transport = event.transportLifecycle!;
      if (transport.frames !== 0 || transport.upgradeBytes !== null || transport.openBytes !== null) return true;
      const wire = transport.wire;
      if (event === clients[0] && !wire) return true;
      return wire !== undefined && (wire.valid !== false || [wire.sent, wire.received].some(side =>
        side.messages !== 0 || side.payloadBytes !== 0 || side.controls !== 0 || side.digest !== ''));
    })) continue;
    const classification = classifyPreUpgrade(clients[0].transportLifecycle!.protocol!, relays[0].transportLifecycle!.protocol!);
    if (!classification) continue;
    preUpgradeConnections.set(connectionKey, classification);
    for (const event of pair) preUpgradeObservers.add(event.observerId);
  }
  for (const observerId of observerSequences.keys()) {
    const lifecycle = lifecycleEvents.get(observerId);
    if (!lifecycle) {
      failures.push({ reason: 'missing_terminal_lifecycle', observerId });
      continue;
    }
    const transport = lifecycle.transportLifecycle;
    if (!transport || !['socket-stream', 'tls-plaintext-stream'].includes(transport.byteBoundary ?? '') || !isNonnegativeSafeInteger(transport.closeBytes) || !isNonnegativeSafeInteger(transport.frames)) {
      failures.push({ reason: 'invalid_terminal_lifecycle', observerId });
      continue;
    }
    const snapshots = [transport.upgradeBytes, transport.openBytes, transport.closeBytes]
      .filter((value): value is number => value !== null);
    if (snapshots.some(value => !isNonnegativeSafeInteger(value))
      || snapshots.some((value, index) => index > 0 && value < snapshots[index - 1])) {
      failures.push({ reason: 'lifecycle_byte_mismatch', observerId });
    }
    if (transport.frames !== (observerRawCounts.get(observerId) ?? 0)) {
      failures.push({ reason: 'transport_occurrence_mismatch', observerId });
    }
    if (lifecycle.observerRole !== 'desktop-local-api' && lifecycle.observerRole !== 'issuer' && !preUpgradeObservers.has(observerId)) {
      const wire = transport.wire;
      if (!wire?.valid) failures.push({ reason: 'missing_or_incomplete_wire_oracle', observerId });
      else if (!digestKey) failures.push({ reason: 'missing_occurrence_digest_key', observerId });
      else for (const [side, direction] of [
        ['sent', lifecycle.observerRole === 'relay-inbound' ? 'relay_to_client' : 'client_to_relay'],
        ['received', lifecycle.observerRole === 'relay-inbound' ? 'client_to_relay' : 'relay_to_client'],
      ] as const) {
        const actual = emptyOccurrences();
        for (const event of events.filter(value => value.observerId === observerId && value.frameKind === 'raw' && value.direction === direction).sort((a, b) => a.sequence - b.sequence)) {
          actual.messages++; actual.payloadBytes += event.frameBytes;
          actual.digest = occurrenceDigest(actual.digest, event.frameBytes, event.frameDigest, digestKey);
        }
        const expected = wire[side];
        if (actual.messages !== expected.messages || actual.payloadBytes !== expected.payloadBytes || actual.digest !== expected.digest) {
          failures.push({ reason: 'independent_occurrence_mismatch', observerId, direction });
        }
      }
    }
    const connectionKey = eventConnections.get(lifecycle);
    const record = connectionKey ? physical.get(connectionKey) : undefined;
    if (record && transport.byteBoundary !== 'tls-plaintext-stream' && transport.closeBytes !== record.connection.authoritativeBytes) {
      failures.push({ reason: 'lifecycle_byte_mismatch', observerId });
    }
  }
  for (const event of events) {
    if (event.frameKind === 'raw' && event.observerRole === 'desktop-client'
      && ['publish', 'search', 'mailbox', 'content'].includes(event.operationKind)
      && !terminalOutcomes.has(event.exchangeDigest)) {
      failures.push({ reason: 'missing_terminal_outcome', eventId: `${event.observerId}:${event.sequence}` });
    }
  }
  for (const [key, measurements] of innerMeasurements) {
    if (measurements.some(event => JSON.stringify(event.costs) !== JSON.stringify(measurements[0].costs))) {
      failures.push({ reason: 'inner_measurement_mismatch', measurement: key });
    }
  }

  const totals = emptySemanticTotals();
  const connections: Array<Record<string, unknown>> = [];
  let physicalBytes = 0;
  let semanticBytes = 0;
  let transportResidualBytes = 0;
  for (const [key, { edge, connection }] of physical) {
    physicalBytes += connection.authoritativeBytes;
    const eventsForConnection = matched.get(key) ?? [];
    const rawEvents = eventsForConnection.filter(event => event.frameKind === 'raw');
    if (!connection.complete || connection.closedAtMicros === null) {
      failures.push({ reason: 'incomplete_connection', connection: key });
    }
    if (!isNonnegativeSafeInteger(connection.authoritativeBytes)) {
      failures.push({ reason: 'invalid_physical_bytes', connection: key });
    }
    const lifecycle = connection.lifecycle;
    if (!lifecycle) {
      failures.push({ reason: 'missing_connection_lifecycle', connection: key });
    } else if (!isNonnegativeSafeInteger(lifecycle.acceptedBytes)
      || lifecycle.backendConnectedBytes !== null && !isNonnegativeSafeInteger(lifecycle.backendConnectedBytes)
      || lifecycle.closedBytes !== connection.authoritativeBytes
      || lifecycle.closedBytes < lifecycle.acceptedBytes
      || lifecycle.backendConnectedBytes !== null && lifecycle.backendConnectedBytes < lifecycle.acceptedBytes
      || lifecycle.closedBytes !== null && lifecycle.backendConnectedBytes !== null
        && lifecycle.closedBytes < lifecycle.backendConnectedBytes) {
      failures.push({ reason: 'lifecycle_byte_mismatch', connection: key });
    }
    if (connection.authoritativeBytes > 0 && rawEvents.length === 0 && !preUpgradeConnections.has(key)) {
      failures.push({ reason: 'missing_semantic_events', connection: key });
    }
    const directions = new Map<string, ClientHeldSemanticEvent[]>();
    for (const event of rawEvents) {
      const entries = directions.get(event.direction) ?? [];
      entries.push(event);
      directions.set(event.direction, entries);
    }
    let attributed = 0;
    for (const [direction, directionEvents] of directions) {
      if (direction === 'local_request' || direction === 'local_response' || direction === 'local_only') {
        for (const event of directionEvents) {
          attributed += event.frameBytes;
          recordSemanticTotals(totals, event, event.frameBytes, terminalOutcomes.get(event.exchangeDigest));
        }
        continue;
      }
      const roles = new Map<string, ClientHeldSemanticEvent[]>();
      for (const event of directionEvents) {
        const entries = roles.get(event.observerRole) ?? [];
        entries.push(event);
        roles.set(event.observerRole, entries);
      }
      if (roles.size !== 2) {
        failures.push({ reason: 'unmatched_or_duplicate_frame', connection: key, direction });
        continue;
      }
      const ordered = [...roles.values()].map(entries => entries.sort((first, second) => first.sequence - second.sequence));
      if (ordered[0].length !== ordered[1].length) {
        failures.push({ reason: 'unmatched_or_duplicate_frame', connection: key, direction });
        continue;
      }
      for (let index = 0; index < ordered[0].length; index++) {
        const pair = [ordered[0][index], ordered[1][index]];
        if (new Set(pair.map(event => event.frameDigest)).size !== 1
          || new Set(pair.map(event => event.exchangeDigest)).size !== 1
          || new Set(pair.map(event => event.frameBytes)).size !== 1) {
          failures.push({ reason: 'frame_pair_mismatch', connection: key, direction, index });
          continue;
        }
        attributed += pair[0].frameBytes;
        recordSemanticPairTotals(totals, pair[0], pair[1], terminalOutcomes);
      }
    }
    const residual = connection.authoritativeBytes - attributed;
    if (!isNonnegativeSafeInteger(residual)) failures.push({ reason: 'negative_residual', connection: key });
    else {
      semanticBytes += attributed;
      transportResidualBytes += residual;
    }
    connections.push({
      relayIndex: edge.relayIndex,
      connectionId: connection.connectionId,
      physicalBytes: connection.authoritativeBytes,
      semanticBytes: attributed,
      transportResidualBytes: isNonnegativeSafeInteger(residual) ? residual : null,
      events: eventsForConnection.length,
      preUpgradeTransport: preUpgradeConnections.get(key) ?? null,
      lifecycle: { ...lifecycle },
    });
  }
  for (const measurements of innerMeasurements.values()) {
    const event = measurements[0];
    const traffic = measurements.find(value => value.trafficClass !== 'cold') ?? event;
    recordSemanticTotals(
      totals,
      { ...event, trafficClass: traffic.trafficClass },
      0,
      terminalOutcomes.get(event.exchangeDigest),
    );
  }
  return {
    valid: failures.length === 0,
    physicalBytes,
    semanticBytes: failures.length === 0 ? semanticBytes : null,
    transportResidualBytes: failures.length === 0 ? transportResidualBytes : null,
    residualDecomposition: 'Unallocated authoritative socket-stream bytes after DATA payload attribution; TLS/WSS/HTTP framing, control and lifecycle are not independently decomposed. TLS observer lifecycle snapshots count plaintext and are not equated to encrypted proxy stream bytes. Socket counters exclude packet retransmission, IP/TCP headers and ACK-only packets.',
    additiveRules: 'Raw frame bytes and outer costs add per matched occurrence; inner semantic costs add once per exchange/layer/phase; terminal outcomes and lifecycle metadata are non-additive',
    totals,
    failures,
    connections,
  };
}


function protocolTupleSide(event: ClientHeldSemanticEvent, connection: IntegratedEdgeConnection): 'front' | 'back' | undefined {
  const expected = event.observerRole === 'relay-inbound' ? connection.relayTuple
    : event.observerRole === 'desktop-client' || event.observerRole === 'relay-outbound' ? connection.clientTuple : null;
  if (!expected || !connection.relayTuple || diagnosticTupleKey(connection.clientTuple) === diagnosticTupleKey(connection.relayTuple)) return;
  const actual = event.socket;
  if (actual.localAddress !== expected.remoteAddress || actual.localPort !== expected.remotePort
    || actual.remoteAddress !== expected.localAddress || actual.remotePort !== expected.localPort) return;
  return event.observerRole === 'relay-inbound' ? 'back' : 'front';
}

function endpointProtocolMatches(event: ClientHeldSemanticEvent, connection: IntegratedEdgeConnection): boolean {
  const protocol = event.transportLifecycle?.protocol, lifetimes = connection.protocolLifetimes;
  const side = protocolTupleSide(event, connection);
  if (!side || !protocol?.valid || !connection.complete || !connection.backendConnected
    || lifetimes?.clock !== 'node-hrtime-same-host' || protocol.monotonicClock !== lifetimes.clock) return false;
  if (side === 'front' && protocol.source !== 'client-http-request' || side === 'back' && protocol.source !== 'relay-http-server') return false;
  const { monotonicStartedMicros: started, monotonicConnectedMicros: connected, monotonicClosedMicros: closed } = protocol;
  if (!isNonnegativeSafeInteger(started) || !isNonnegativeSafeInteger(connected) || !isNonnegativeSafeInteger(closed)
    || started > connected || connected > closed) return false;
  for (const life of [lifetimes.front, lifetimes.back]) {
    if (!isNonnegativeSafeInteger(life.connectedMicros) || !isNonnegativeSafeInteger(life.closedMicros)
      || life.connectedMicros > life.closedMicros) return false;
  }
  if (lifetimes.front.connectedMicros > lifetimes.back.connectedMicros!) return false;
  // Both independent actual socket lifetimes must overlap. No inferred connection attempt,
  // wall-clock tolerance or arbitrary post-close grace period can establish this match.
  const lifetime = lifetimes[side];
  return connected <= lifetime.closedMicros! && closed >= lifetime.connectedMicros!;
}

function diagnosticTupleKey(tuple: DiagnosticSocketTuple): string {
  const endpoints = [
    [tuple.localAddress, tuple.localPort],
    [tuple.remoteAddress, tuple.remotePort],
  ].sort((first, second) => JSON.stringify(first).localeCompare(JSON.stringify(second)));
  return JSON.stringify(endpoints);
}

function emptySemanticTotals() {
  return {
    byOperationKind: {} as Record<string, number>,
    byExchange: {} as Record<string, number>,
    byPhase: {} as Record<string, number>,
    byDestination: {} as Record<string, number>,
    byOutcome: {} as Record<string, number>,
    byTrafficClass: {} as Record<string, number>,
    costsByOperationKind: {} as Record<string, Record<string, number>>,
    costsByExchange: {} as Record<string, Record<string, number>>,
    costsByPhase: {} as Record<string, Record<string, number>>,
    costsByDestination: {} as Record<string, Record<string, number>>,
    costsByOutcome: {} as Record<string, Record<string, number>>,
    costsByTrafficClass: {} as Record<string, Record<string, number>>,
  };
}

function recordSemanticPairTotals(
  totals: ReturnType<typeof emptySemanticTotals>,
  first: ClientHeldSemanticEvent,
  second: ClientHeldSemanticEvent,
  terminalOutcomes: ReadonlyMap<string, ClientHeldSemanticEvent['outcome']>,
): void {
  const pair = [first, second];
  const label = pair.find(event => event.operationKind !== 'private-operation' && event.operationKind !== 'control') ?? first;
  const outcome = label.direction === 'client_to_relay'
    ? pair.find(event => event.observerRole === 'relay-inbound') ?? second
    : pair.find(event => event.observerRole === 'desktop-client' || event.observerRole === 'relay-outbound') ?? second;
  const traffic = pair.find(event => event.trafficClass !== 'cold') ?? label;
  recordSemanticTotals(totals, {
    ...label,
    outcome: outcome.outcome,
    trafficClass: traffic.trafficClass,
    destinationDigest: label.destinationDigest ?? outcome.destinationDigest,
  }, first.frameBytes, terminalOutcomes.get(first.exchangeDigest));
}

function recordSemanticTotals(
  totals: ReturnType<typeof emptySemanticTotals>,
  event: ClientHeldSemanticEvent,
  bytes: number,
  terminalOutcome?: ClientHeldSemanticEvent['outcome'],
): void {
  const outcome = terminalOutcome ?? event.outcome;
  addTotal(totals.byOperationKind, event.operationKind, bytes);
  addTotal(totals.byExchange, event.exchangeDigest, bytes);
  addTotal(totals.byPhase, event.phase, bytes);
  addTotal(totals.byDestination, event.destinationDigest ?? 'unattributed', bytes);
  addTotal(totals.byOutcome, outcome, bytes);
  addTotal(totals.byTrafficClass, event.trafficClass, bytes);
  addCosts(totals.costsByOperationKind, event.operationKind, event.costs);
  addCosts(totals.costsByExchange, event.exchangeDigest, event.costs);
  addCosts(totals.costsByPhase, event.phase, event.costs);
  addCosts(totals.costsByDestination, event.destinationDigest ?? 'unattributed', event.costs);
  addCosts(totals.costsByOutcome, outcome, event.costs);
  addCosts(totals.costsByTrafficClass, event.trafficClass, event.costs);
}

function addCosts(
  totals: Record<string, Record<string, number>>,
  key: string,
  costs: ClientHeldSemanticEvent['costs'],
): void {
  const target = totals[key] ??= {};
  for (const [field, bytes] of Object.entries(costs)) target[field] = (target[field] ?? 0) + bytes;
}

function addTotal(totals: Record<string, number>, key: string, bytes: number): void {
  totals[key] = (totals[key] ?? 0) + bytes;
}

export class IntegratedEdgeProxy {
  readonly endpoint: string;
  readonly baselineBytes = 0;
  private readonly server: Server;
  private readonly connections = new Map<number, {
    front: Socket;
    back: Socket;
    record: IntegratedEdgeConnection;
    native?: { front: () => SocketDisposition; back: () => SocketDisposition };
  }>();
  private nextConnectionId = 0;
  private stopped = false;
  private stopFlight?: Promise<void>;

  private constructor(readonly relayIndex: number, readonly backendPort: number, host: string, private readonly sampler = loadNativeSocketSampler()) {
    this.endpoint = '';
    this.server = createServer({ allowHalfOpen: true }, front => this.accept(front));
    this.server.listen(0, host);
  }

  static async start(relayIndex: number, backendPort: number, host: string, sampler?: NativeSocketSampler): Promise<IntegratedEdgeProxy> {
    const proxy = new IntegratedEdgeProxy(relayIndex, backendPort, host, sampler);
    await new Promise<void>((accept, reject) => {
      proxy.server.once('error', reject);
      proxy.server.once('listening', accept);
    });
    const address = proxy.server.address();
    if (!address || typeof address === 'string') throw new Error('Integrated edge proxy listener failed');
    (proxy as { endpoint: string }).endpoint = host.includes(':')
      ? `wss://[${host}]:${address.port}/`
      : `wss://${host}:${address.port}/`;
    return proxy;
  }

  snapshot() {
    const connections = [...this.connections.values()].map(({ record }) => ({ ...record,
      ...(record.protocolLifetimes ? { protocolLifetimes: { clock: record.protocolLifetimes.clock,
        front: { ...record.protocolLifetimes.front }, back: { ...record.protocolLifetimes.back } } } : {}) }));
    const incomplete = connections.filter(connection => !connection.complete);
    return {
      baselineBytes: this.baselineBytes,
      totalBytes: connections.reduce((sum, connection) => sum + connection.authoritativeBytes, 0),
      connections,
      complete: incomplete.length === 0,
      coverageMismatches: incomplete.map(connection => ({
        connectionId: connection.connectionId,
        reason: 'connection_lifecycle_incomplete',
      })),
    };
  }

  interruptionSnapshot() {
    let closed = 0, frontRead = 0, frontWritten = 0, backRead = 0, backWritten = 0;
    for (const { front, back, record } of this.connections.values()) {
      if (record.complete) closed++;
      frontRead += front.bytesRead; frontWritten += front.bytesWritten;
      backRead += back.bytesRead; backWritten += back.bytesWritten;
    }
    return { relayIndex: this.relayIndex, status: 'partial-unreconciled', complete: false,
      connections: this.connections.size, closedConnections: closed, openConnections: this.connections.size - closed,
      socketStreamBytes: { frontRead, frontWritten, backRead, backWritten },
      packetCoverage: 'not-established',
    };
  }

  async stop(): Promise<void> {
    if (this.stopFlight) return this.stopFlight;
    this.stopped = true;
    this.stopFlight = (async () => {
      const closed: Promise<void>[] = [];
      for (const { front, back } of this.connections.values()) {
        for (const socket of [front, back]) {
          if (!socket.closed) closed.push(new Promise<void>(resolve => socket.once('close', () => resolve())));
          socket.destroy();
        }
      }
      if (this.server.listening) await new Promise<void>(accept => this.server.close(() => accept()));
      await Promise.all(closed);
      // Listener closure alone does not wait for independently owned backend handles.
      for (const connectionId of this.connections.keys()) this.finish(connectionId);
    })();
    return this.stopFlight;
  }

  private accept(front: Socket): void {
    const connectionId = ++this.nextConnectionId;
    const record: IntegratedEdgeConnection = {
      connectionId,
      protocolLifetimes: { clock: 'node-hrtime-same-host', front: { connectedMicros: Number(process.hrtime.bigint() / 1000n), closedMicros: null },
        back: { connectedMicros: null, closedMicros: null } },
      observedAtMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000),
      closedAtMicros: null,
      clientBytesRead: 0,
      clientBytesWritten: 0,
      authoritativeBytes: 0,
      backendConnected: false,
      complete: false,
      clientTuple: socketTuple(front),
      relayTuple: null,
      lifecycle: {
        acceptedBytes: front.bytesRead + front.bytesWritten,
        backendConnectedBytes: null,
        closedBytes: null,
      },
    };
    const back = new Socket({ allowHalfOpen: true }).connect({ port: this.backendPort, host: hostFor(this.endpoint) });
    const native = this.sampler ? { front: observeSocketDisposition(front, this.sampler), back: observeSocketDisposition(back, this.sampler) } : undefined;
    this.connections.set(connectionId, { front, back, record, native });
    back.once('connect', () => {
      if (this.sampler) record.backendConnectedAtMicros = Math.floor((performance.timeOrigin + performance.now()) * 1000);
      record.protocolLifetimes!.back.connectedMicros = Number(process.hrtime.bigint() / 1000n);
      record.backendConnected = true;
      record.relayTuple = socketTuple(back);
      record.lifecycle.backendConnectedBytes = front.bytesRead + front.bytesWritten;
    });
    front.on('error', () => back.destroy());
    back.on('error', () => front.destroy());
    front.pipe(back).pipe(front);
    const close = () => this.finish(connectionId);
    front.once('close', () => { record.protocolLifetimes!.front.closedMicros = Number(process.hrtime.bigint() / 1000n); close(); });
    back.once('close', () => { record.protocolLifetimes!.back.closedMicros = Number(process.hrtime.bigint() / 1000n); close(); });
  }

  private finish(connectionId: number): void {
    const connection = this.connections.get(connectionId);
    if (!connection || connection.record.complete) return;
    const { front, back, record } = connection;
    if (!front.closed || !back.closed) return;
    if (connection.native) {
      record.nativeDisposition = { front: connection.native.front(), back: connection.native.back() };
      record.backendBytesRead = back.bytesRead; record.backendBytesWritten = back.bytesWritten;
    }
    record.clientBytesRead = front.bytesRead;
    record.clientBytesWritten = front.bytesWritten;
    record.authoritativeBytes = front.bytesRead + front.bytesWritten;
    record.lifecycle.closedBytes = record.authoritativeBytes;
    record.closedAtMicros = Math.floor((performance.timeOrigin + performance.now()) * 1000);
    record.complete = true;
  }
}

function hostFor(endpoint: string): string {
  return new URL(endpoint).hostname.replace(/^\[|\]$/g, '');
}

function socketTuple(socket: Socket): DiagnosticSocketTuple {
  return Object.freeze({
    localAddress: socket.localAddress ?? '',
    localPort: socket.localPort ?? 0,
    remoteAddress: socket.remoteAddress ?? '',
    remotePort: socket.remotePort ?? 0,
  });
}
