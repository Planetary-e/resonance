/** Local-only diagnostic orchestration. No observer/plan identifier enters HTTP or WSS. */
export interface PublicationVectorRow { endpoint: string; units: number }
export interface PublicationVectorStatus { requested: number; completed: number; unknown: number; unused: number; complete: boolean; closed: boolean }
export function requirePublicationVectorSix(enabled: boolean, config: {
  sessionPreflight: boolean; bundledNative: boolean; pairStartupOnly: boolean; mode: string;
  profile: string; publications: number; operations: number; publicationContacts: boolean; contentHandoff: boolean;
}): void {
  if (enabled && (!config.sessionPreflight || !config.bundledNative || config.pairStartupOnly || config.mode !== 'smoke'
    || config.profile !== 'nominal' || config.publications !== 12 || config.operations !== 6
    || !config.publicationContacts || !config.contentHandoff)) throw new Error('Publication vector six requires the fixed bundled native nominal development control and both private design flags');
}
export function publicationVectorComplete(status: unknown): status is PublicationVectorStatus {
  const row = status as PublicationVectorStatus | null;
  return !!row && row.requested === 15 && row.completed === 15 && row.unknown === 0 && row.unused === 0 && row.complete === true && row.closed === true;
}
/** Mapping is by the existing exact proxy roster, never the owner's identity or a new observer tag. */
export function publicationVectorBuckets(vector: readonly PublicationVectorRow[], endpoints: readonly string[], entries: number) {
  if (entries < 1 || entries > 3 || endpoints.length !== 5 + entries || new Set(endpoints).size !== endpoints.length
    || !Array.isArray(vector) || new Set(vector.map(row => row.endpoint)).size !== vector.length) throw new Error('Invalid publication vector roster');
  const rows = vector.map(row => {
    const index = endpoints.indexOf(row.endpoint);
    if (index < 0 || !Number.isSafeInteger(row.units) || row.units < 1 || row.units > 45
      || (index < 5 ? row.units !== 6 : row.units % 3 !== 0)) throw new Error('Unplanned publication vector source');
    return { bucket: `integrated-relay-${index}`, weight: row.units, source: index };
  });
  if (rows.filter(row => row.source < 5).length !== 5 || rows.filter(row => row.source >= 5).reduce((sum, row) => sum + row.weight, 0) !== 45) {
    throw new Error('Incomplete publication vector');
  }
  return rows;
}

export function sixPublicationVectorsComplete(attempts: readonly {
  stage: string; pair: number; worker: number; role: string; sequence?: number;
  phase: string; errorClass?: string; status?: unknown;
}[]): boolean {
  if (attempts.length !== 6 || attempts.some(row => row.phase !== 'responded' || row.errorClass || !publicationVectorComplete(row.status))) return false;
  const publications = attempts.filter(row => row.stage === 'operation');
  if (publications.length !== 2 || new Set(publications.map(row => row.pair)).size !== 2) return false;
  return [0, 1].every(worker => {
    const operation = publications.filter(row => row.worker === worker && row.sequence === worker * 3 && row.role === 'need');
    if (operation.length !== 1) return false;
    const warmups = attempts.filter(row => row.stage === 'warmup' && row.worker === worker && row.pair === operation[0].pair);
    return warmups.length === 2 && new Set(warmups.map(row => row.role)).size === 2
      && warmups.some(row => row.role === 'need') && warmups.some(row => row.role === 'offer');
  });
}

/**
 * Bounded-six forecast, not an upper bound on all automatic work. One normal
 * fresh five-front inbox scan can pay entry contact + indirect destination
 * discovery + envelope discovery for each RPC (5 * 3 on one independently
 * chosen entry), and two discovery actions at each destination. Reserve every
 * possible entry: do not average independent route draws across three entries.
 * Other scans, sender lookups/replay, publication repair and content stay live
 * and observed, but are not bounded by this one-round allowance.
 */
export function publicationVectorAdmission(
  vector: readonly PublicationVectorRow[], endpoints: readonly string[], entries: number,
  concurrentMaintenanceScan = false,
) {
  const foreground = publicationVectorBuckets(vector, endpoints, entries);
  const allowance = concurrentMaintenanceScan
    ? endpoints.map((_, source) => ({ bucket: `integrated-relay-${source}`, source, weight: source < 5 ? 2 : 15 }))
    : [];
  const combined = new Map(foreground.map(row => [row.bucket, { ...row }]));
  for (const row of allowance) {
    const existing = combined.get(row.bucket);
    combined.set(row.bucket, { ...row, weight: row.weight + (existing?.weight ?? 0) });
  }
  return {
    foreground, allowance, total: [...combined.values()],
    supportedConcurrentMaintenanceRounds: concurrentMaintenanceScan ? 1 : 0,
    hardBackgroundBound: false as const,
  };
}
