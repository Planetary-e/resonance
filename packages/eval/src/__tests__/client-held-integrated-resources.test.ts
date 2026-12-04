import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  INTEGRATED_OPERATIONS,
  INTEGRATED_PUBLICATIONS,
  contentRequestNeedsDrive,
  createIntegratedClientHeldChannel,
  expectedPairTokenCount,
  fixedEmbedding,
  fixedFingerprint,
  fixtureText,
  integratedOperationErrorDetails,
  integratedSearchDetails,
  isIntegratedQualificationShape,
  operationKind,
  summarizeIntegratedOperations,
  waitForIntegratedApi,
  writeIntegratedArtifact,
  type IntegratedOperationRecord,
} from '../client-held-integrated-fixtures.js';
import { IntegratedEdgeProxy, summarizeIntegratedNetwork } from '../client-held-integrated-network.js';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

async function echoEndpoint(): Promise<{ server: Server; port: number }> {
  const server = createServer(socket => socket.pipe(socket));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Echo endpoint unavailable');
  return { server, port: address.port };
}

async function closeServer(server: Server): Promise<void> {
  if (server.listening) await new Promise<void>(accept => server.close(() => accept()));
}

describe('DEC-025 integrated resource fixtures', () => {
  it('retains rejected-route diagnostics and partial phases when recording failures', () => {
    const rejectedRoutes = [{ relayId: 'relay-1', error: 'timeout' }];
    expect(integratedSearchDetails({ status: 200, body: { rejectedRoutes } }, 4, 'generation-1')).toEqual({
      apiStatus: 200,
      relaySearchCount: 4,
      expectedGenerationId: 'generation-1',
      rejectedRoutes,
    });
    expect(integratedSearchDetails({ status: 200, body: {} }, 4, 'generation-1').rejectedRoutes).toBeNull();

    const phases = { requestMs: 12, ownerReceiveMs: 10_000 };
    const details = integratedOperationErrorDetails({ request: { status: 200 }, phases }, new Error('timeout'));
    expect(details).toMatchObject({ request: { status: 200 }, phases });
    expect(details.error).toContain('timeout');
  });

  it('waits for the durable client-held match before channel setup and preserves failures', async () => {
    const calls: string[] = [];
    let matchReads = 0;
    const owner = {
      async api(path: string, _body?: unknown) {
        calls.push(path);
        if (path === '/api/channels') return { status: 200, body: { channelId: 'channel-1' } };
        matchReads++;
        return {
          status: 200,
          body: matchReads === 1 ? [] : matchReads === 2
            ? [{ id: 'match-1', clientHeld: false }]
            : [{ id: 'match-1', clientHeld: true }],
        };
      },
    };
    const channel = await createIntegratedClientHeldChannel(owner, 'match-1', Date.now() + 1000);
    expect(channel.body.channelId).toBe('channel-1');
    expect(calls).toEqual(['/api/matches', '/api/matches', '/api/matches', '/api/channels']);

    const refused = {
      async api(path: string) {
        return path === '/api/matches'
          ? { status: 200, body: [{ id: 'match-1', clientHeld: true }] }
          : { status: 503, body: { error: 'Protocol v2 mailbox match not found' } };
      },
    };
    await expect(createIntegratedClientHeldChannel(refused, 'match-1', Date.now() + 1000))
      .rejects.toThrow('Channel setup failed');

    const absentCalls: string[] = [];
    const absent = {
      async api(path: string) {
        absentCalls.push(path);
        return { status: 200, body: [{ id: 'match-1', clientHeld: false }] };
      },
    };
    await expect(createIntegratedClientHeldChannel(absent, 'match-1', Date.now() - 1))
      .rejects.toThrow('Desktop API condition timed out');
    expect(absentCalls).toEqual(['/api/matches']);
  });

  it('fails closed when any summary run lacks valid network evidence or a denominator', () => {
    const valid = {
      evaluation: { networkCoveragePass: true },
      network: { coverageMismatches: [], totalPhysicalBytes: 1024 },
      operations: { good: 1 },
    };
    expect(summarizeIntegratedNetwork([valid, valid], 1024)).toEqual({
      valid: true,
      physicalNetworkBytes: 2048,
      bytesPerGoodOperation: 1024,
      networkPass: true,
    });
    const invalidRuns = [
      {
        evaluation: { networkCoveragePass: false },
        network: { coverageMismatches: [{ reason: 'connection_lifecycle_incomplete' }], totalPhysicalBytes: null },
        operations: { good: 1 },
      },
      { ...valid, evaluation: { networkCoveragePass: false } },
      { ...valid, network: { ...valid.network, totalPhysicalBytes: -1 } },
      { ...valid, network: { ...valid.network, totalPhysicalBytes: Number.NaN } },
      { ...valid, operations: { good: 0 } },
    ];
    for (const run of invalidRuns) {
      expect(summarizeIntegratedNetwork([valid, run], 1024)).toEqual({
        valid: false,
        physicalNetworkBytes: null,
        bytesPerGoodOperation: null,
        networkPass: false,
      });
    }
  });

  it('uses deterministic normalized vectors and unique fixed fingerprints', () => {
    const first = fixedEmbedding(fixtureText(0));
    expect(first).toHaveLength(768);
    expect(Array.from(first)).toEqual(Array.from(fixedEmbedding(fixtureText(0))));
    expect(Math.sqrt(first.reduce((sum, value) => sum + value * value, 0))).toBeCloseTo(1, 5);
    expect(Array.from(fixedFingerprint(fixtureText(0)))).toEqual(Array.from(fixedFingerprint(fixtureText(0))));
    const fingerprints = Array.from({ length: 12 }, (_, index) => Buffer.from(fixedFingerprint(fixtureText(index))).toString('base64'));
    expect(new Set(fingerprints).size).toBe(12);
  });

  it('preserves the frozen shape and bounded per-pair wallet sizing', () => {
    expect(isIntegratedQualificationShape(INTEGRATED_PUBLICATIONS, INTEGRATED_OPERATIONS)).toBe(true);
    expect(isIntegratedQualificationShape(12, 6)).toBe(false);
    expect(Array.from({ length: 1002 }, (_, index) => operationKind(index)).reduce((counts, kind) => {
      counts[kind]++;
      return counts;
    }, { publish: 0, search: 0, mailbox: 0 })).toEqual({ publish: 334, search: 334, mailbox: 334 });
    expect(expectedPairTokenCount(48)).toBeLessThanOrEqual(4096);
    expect(expectedPairTokenCount(48) % 256).toBe(0);
    expect(expectedPairTokenCount(3)).toBe(256);
  });

  it('keeps partial outcomes in the success denominator and exact replay separate', () => {
    const record = (sequence: number, outcome: IntegratedOperationRecord['outcome']): IntegratedOperationRecord => ({
      sequence,
      kind: operationKind(sequence),
      worker: 0,
      pair: 0,
      outcome,
      latencyMs: 10 + sequence,
      offeredWaitMs: 0,
    });
    const summary = summarizeIntegratedOperations([
      record(0, 'good'), record(1, 'uncertain'), record(2, 'refused'),
      record(3, 'good'), record(4, 'inconclusive'), record(5, 'retry'),
    ]);
    expect(summary.submitted).toBe(5);
    expect(summary.good).toBe(2);
    expect(summary.retries).toBe(1);
    expect(summary.successFraction).toBe(0.4);
    expect(summary.partialFailureEvidence.map(value => value.sequence)).toEqual([1, 2, 4]);
  });

  it('never overwrites an existing integrated artifact', () => {
    const directory = mkdtempSync(join(tmpdir(), 'dec025-artifact-writer-'));
    directories.push(directory);
    const name = 'client-held-integrated-development-smoke-nominal-run-1.json';
    const path = writeIntegratedArtifact(directory, name, { first: true });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ first: true });
    expect(() => writeIntegratedArtifact(directory, name, { second: true })).toThrow(/exists|EEXIST/);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ first: true });
    expect(() => writeIntegratedArtifact(directory, '../client-held-local-resources.json', {})).toThrow('Invalid integrated artifact name');
  });

  it('counts duplicate/shared connections once at their authoritative endpoint with a startup-zero baseline', async () => {
    const echo = await echoEndpoint();
    const first = await IntegratedEdgeProxy.start(0, echo.port, '127.0.0.1');
    const second = await IntegratedEdgeProxy.start(1, echo.port, '127.0.0.1');
    const clients: Socket[] = [];
    try {
      expect(first.snapshot()).toMatchObject({ baselineBytes: 0, totalBytes: 0, complete: true });
      for (const proxy of [first, second]) {
        const client = connect(Number(new URL(proxy.endpoint).port), '127.0.0.1');
        clients.push(client);
        await once(client, 'connect');
        client.write('abc');
        const [reply] = await once(client, 'data');
        expect(reply.toString()).toBe('abc');
        client.end();
        await once(client, 'close');
      }
      for (const proxy of [first, second]) {
        const snapshot = await waitForIntegratedApi(async () => proxy.snapshot(), value => value.complete, Date.now() + 1000, 1);
        expect(snapshot.totalBytes).toBe(6);
        expect(proxy.snapshot().totalBytes).toBe(6);
        expect(snapshot.connections[0]).toMatchObject({ backendConnected: true, complete: true });
      }
    } finally {
      for (const client of clients) client.destroy();
      await Promise.all([first.stop(), second.stop()]);
      await closeServer(echo.server);
    }
  });

  it('polls a queued mailbox until durable sender acknowledgement', async () => {
    const states = ['queued', 'queued', 'acknowledged'];
    let calls = 0;
    const result = await waitForIntegratedApi(
      async () => ({ state: states[Math.min(calls++, states.length - 1)] }),
      response => response.state === 'acknowledged',
      Date.now() + 1000,
      1,
    );
    expect(result.state).toBe('acknowledged');
    expect(calls).toBe(3);
  });

  it('retains failed sockets with immutable identity and complete lifecycle evidence', async () => {
    const unavailable = await echoEndpoint();
    await closeServer(unavailable.server);
    const proxy = await IntegratedEdgeProxy.start(0, unavailable.port, '127.0.0.1');
    const client = connect(Number(new URL(proxy.endpoint).port), '127.0.0.1');
    client.on('error', () => {});
    try {
      const closed = once(client, 'close');
      await once(client, 'connect');
      await closed;
      const snapshot = await waitForIntegratedApi(async () => proxy.snapshot(), value => value.complete, Date.now() + 1000, 1);
      expect(snapshot.coverageMismatches).toEqual([]);
      expect(snapshot.connections[0]).toMatchObject({
        connectionId: 1,
        backendConnected: false,
        complete: true,
      });
      expect(snapshot.connections[0].closedAtMicros).not.toBeNull();
    } finally {
      client.destroy();
      await proxy.stop();
    }
  });

  it('does not drive another requester run after a content POST already sent', () => {
    expect(contentRequestNeedsDrive({ status: 200, body: { requestId: 'creq_test' } })).toBe(false);
    expect(contentRequestNeedsDrive({ status: 503, body: { error: 'counterparty_offline' } })).toBe(true);
    expect(contentRequestNeedsDrive({ status: 200, body: {} })).toBe(true);
  });
});
