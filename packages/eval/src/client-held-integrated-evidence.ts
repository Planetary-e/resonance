import { createHash, type Hash } from 'node:crypto';
/** Fixture-only immutable evidence/correlation. Never sends protocol work or changes authorization. */
export class IntegratedEvidenceAttributionError extends Error {
  constructor(message: string) { super(message); this.name = 'IntegratedEvidenceAttributionError'; }
}
export const EVIDENCE_CLOCK = 'node-hrtime-same-host' as const;
export const evidenceMicros = () => Number(process.hrtime.bigint() / 1000n);
export interface IntegratedEvidenceBatch { schemaVersion: 1; cursor: number; events: readonly any[] }
export interface IntegratedEvidenceWindow {
  id: number; kind: string; key: string; startedMicros: number; respondedMicros: number | null;
}
function integer(value: unknown): value is number { return Number.isSafeInteger(value) && Number(value) >= 0; }
function immutable<T>(value: T): T {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) immutable(child); Object.freeze(value); }
  return value;
}

export class IntegratedEvidenceSource {
  private rows: any[] = [];
  constructor(private readonly clock = evidenceMicros) {}
  record(value: object): void {
    const time = this.clock();
    if (!integer(time) || time < (this.rows.at(-1)?.monotonicAtMicros ?? 0)) throw Error('Evidence source clock regressed');
    this.rows.push(immutable({ ...structuredClone(value), atMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000),
      evidenceClock: EVIDENCE_CLOCK, monotonicAtMicros: time, evidenceSequence: this.rows.length + 1 }));
  }
  read(cursor = 0): IntegratedEvidenceBatch {
    if (!integer(cursor) || cursor > this.rows.length) throw Error('Invalid evidence cursor');
    return Object.freeze({ schemaVersion: 1 as const, cursor: this.rows.length, events: Object.freeze(this.rows.slice(cursor)) });
  }
}

export class IntegratedEvidenceJournal {
  private cursors: number[];
  private sources: any[][];
  private prefix: Hash[];
  private tail: Promise<unknown> = Promise.resolve();
  private windows: IntegratedEvidenceWindow[] = [];
  constructor(private readonly read: Array<(cursor: number) => Promise<IntegratedEvidenceBatch>>) {
    this.cursors = read.map(() => 0); this.sources = read.map(() => []); this.prefix = read.map(() => createHash('sha256'));
  }
  get size(): number { return this.cursors.reduce((sum, cursor) => sum + cursor, 0); }
  // One explicit final/export snapshot. collect/finalize never copy run history.
  snapshot(): readonly any[] { return Object.freeze(this.sources.flat()); }
  private serialized<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work); this.tail = result.then(() => undefined, () => undefined); return result;
  }
  private validate(batch: IntegratedEvidenceBatch, start: number, previous: any, digest: Hash, checkpoint?: { cursor: number; digest: string }): Hash {
    if (batch?.schemaVersion !== 1 || !integer(batch.cursor) || batch.cursor < start
      || !Array.isArray(batch.events) || batch.events.length !== batch.cursor - start) throw Error('Invalid evidence cursor batch');
    const check = () => { if (digest.copy().digest('hex') !== checkpoint!.digest) throw Error('Final evidence changed or lost an immutable prefix'); };
    if (checkpoint?.cursor === 0) check();
    let last = previous?.monotonicAtMicros ?? 0;
    for (const [index, row] of batch.events.entries()) {
      if (!row || Object.hasOwn(row, 'relayIndex') || row.evidenceSequence !== start + index + 1 || row.evidenceClock !== EVIDENCE_CLOCK
        || !integer(row.monotonicAtMicros) || row.monotonicAtMicros < last) throw Error('Evidence sequence or monotonic clock mismatch');
      last = row.monotonicAtMicros;
      digest.update(JSON.stringify(row)).update('\n');
      if (checkpoint?.cursor === row.evidenceSequence) check();
    }
    return digest;
  }
  private append(index: number, rows: readonly any[]): void {
    for (const row of rows) {
      // IPC owns the incoming row; freeze one canonical parent copy, indexed
      // only by source. No near-duplicate flattened history is retained.
      this.sources[index].push(immutable({ ...row, relayIndex: index }));
    }
    this.cursors[index] += rows.length;
  }
  collect(): Promise<void> {
    return this.serialized(async () => {
      const batches = await Promise.all(this.read.map((read, index) => read(this.cursors[index])));
      if (batches.length !== this.cursors.length) throw Error('Missing evidence source');
      // Validate every source before advancing any cursor; failures remain replayable.
      const digests = batches.map((batch, index) => this.validate(batch, this.cursors[index], this.sources[index].at(-1), this.prefix[index].copy()));
      batches.forEach((batch, index) => { this.append(index, batch.events); this.prefix[index] = digests[index]; });
    });
  }
  finalize(full: IntegratedEvidenceBatch[]): Promise<void> {
    return this.serialized(async () => {
      if (full.length !== this.cursors.length) throw Error('Missing final evidence source');
      const digests = full.map((batch, index) => {
        if (batch.cursor < this.cursors[index]) throw Error('Final evidence changed or lost an immutable prefix');
        return this.validate(batch, 0, undefined, createHash('sha256'), { cursor: this.cursors[index], digest: this.prefix[index].copy().digest('hex') });
      });
      // One final validation/hash pass, no history clones; append only uncollected tails.
      for (const [index, batch] of full.entries()) { this.append(index, batch.events.slice(this.cursors[index])); this.prefix[index] = digests[index]; }
    });
  }
  begin(kind: string, key: string, startedMicros = evidenceMicros()): IntegratedEvidenceWindow {
    if (!integer(startedMicros)) throw Error('Invalid evidence window start');
    const window = { id: this.windows.length + 1, kind, key, startedMicros, respondedMicros: null };
    this.windows.push(window); return window;
  }
  close(window: IntegratedEvidenceWindow, respondedMicros: number, startedMicros = window.startedMicros): void {
    if (!this.windows.includes(window) || window.respondedMicros !== null || !integer(respondedMicros)
      || !integer(startedMicros) || startedMicros < window.startedMicros || respondedMicros < startedMicros) throw Error('Invalid evidence response window');
    window.startedMicros = startedMicros; window.respondedMicros = respondedMicros;
  }
  identify(window: IntegratedEvidenceWindow, key: string): void {
    if (!this.windows.includes(window) || !key) throw Error('Invalid evidence correlation identity');
    window.key = key;
  }
  select(window: IntegratedEvidenceWindow, predicate: (row: any) => boolean): any[] {
    if (window.respondedMicros === null) throw Error('Evidence response window is not closed');
    // Fingerprint/type/scope are not unique request IDs. Refuse indistinguishable
    // overlapping search windows rather than assigning a shared event to both.
    if (window.kind === 'search' && this.windows.some(other => other !== window && other.kind === window.kind && other.key === window.key
      && other.startedMicros <= window.respondedMicros! && (other.respondedMicros ?? Infinity) >= window.startedMicros)) {
      throw new IntegratedEvidenceAttributionError('Ambiguous overlapping search evidence window');
    }
    const selected: any[] = [];
    for (const rows of this.sources) for (const row of rows) {
      if (row.monotonicAtMicros >= window.startedMicros && row.monotonicAtMicros < window.respondedMicros! && predicate(row)) selected.push(row);
    }
    return selected;
  }
  describe(window: IntegratedEvidenceWindow) { return { ...window, clock: EVIDENCE_CLOCK }; }
}

export const integratedSearchScope = (group: string, epoch: string) => [group, epoch].join(String.fromCharCode(10));
export function publicationEvidence(journal: IntegratedEvidenceJournal, window: IntegratedEvidenceWindow, publicationId: string): any[] {
  return journal.select(window, value => value.kind === 'publication' && value.publicationId === publicationId);
}
export function searchEvidence(journal: IntegratedEvidenceJournal, window: IntegratedEvidenceWindow, fingerprint: string, group: string, epoch: string, requestId: string): any[] {
  if (!requestId) throw new IntegratedEvidenceAttributionError('Missing exact signed search request identity');
  return journal.select(window, value => value.requestId === requestId && value.kind === 'search' && value.fingerprint === fingerprint
    && value.itemType === 'need' && value.scope === integratedSearchScope(group, epoch));
}
export function mailboxEvidence(journal: IntegratedEvidenceJournal, window: IntegratedEvidenceWindow,
  requestId: string, generationId: string, ownerRespondedMicros: number, offline: any) {
  if (!integer(ownerRespondedMicros) || ownerRespondedMicros < window.startedMicros || window.respondedMicros === null
    || ownerRespondedMicros > window.respondedMicros) throw Error('Invalid mailbox response phase bounds');
  const events = journal.select(window, value => value.requestId === requestId);
  const deposits = events.filter(value => value.kind === 'mailbox-deposit' && value.generationId === generationId && ['stored', 'duplicate'].includes(value.status));
  const acknowledged = events.filter(value => value.kind === 'mailbox-ack' && value.generationId === generationId
    && ['acknowledged', 'duplicate'].includes(value.status));
  const fetched = events.filter(value => value.kind === 'mailbox-ack-fetch' && value.generationId === generationId && value.status === 'acknowledged');
  const committed = offline?.evidenceAckClock === EVIDENCE_CLOCK && offline.evidenceAckCommits?.some((value: any) => (
    value.generationId === generationId && integer(value.monotonicAtMicros)
    && value.monotonicAtMicros >= window.startedMicros && value.monotonicAtMicros < window.respondedMicros!
  )) === true;
  return { events, deposits, acknowledged, fetched, committed };
}

export function exactSearchRequestId(observations: readonly any[], window: IntegratedEvidenceWindow,
  fingerprint: string, group: string, epoch: string, replicas: number): string {
  if (window.respondedMicros === null || !Array.isArray(observations)) throw new IntegratedEvidenceAttributionError('Missing search client evidence');
  const matching = observations.filter(row => row.fingerprint === fingerprint && row.itemType === 'need' && row.scope === integratedSearchScope(group, epoch));
  if (matching.some(row => row.evidenceClock !== EVIDENCE_CLOCK || !integer(row.monotonicAtMicros))) throw Error('Invalid search client evidence clock');
  const rows = matching.filter(row => row.monotonicAtMicros >= window.startedMicros && row.monotonicAtMicros < window.respondedMicros!);
  const ids = new Set(rows.map(row => row.requestId));
  if (ids.size !== 1 || typeof rows[0]?.requestId !== 'string' || rows.length !== replicas
    || new Set(rows.map(row => row.relayId)).size !== replicas || rows.some(row => typeof row.relayId !== 'string')) {
    throw new IntegratedEvidenceAttributionError('Missing or ambiguous exact signed search request identity');
  }
  return rows[0].requestId;
}
