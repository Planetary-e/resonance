import { AsyncLocalStorage } from 'node:async_hooks';
import type { ClientHeldSemanticEvent } from '@resonance/core';

export type ForecastTask = { sequence: number; incarnation: number; parentSequence: number | null;
  method: string; trigger: 'scheduled' | 'manual' | 'status' | 'direct-or-open'; awaitsTaskSequence?: number; startedAtMs: number;
  finishedAtMs?: number; outcome?: 'fulfilled' | 'rejected' };
export type ForecastScope = { sequence: number; incarnation: number; label: string;
  parentTaskSequence?: number; logicalScopeGroup?: number; destinationGroup?: number };
const METHODS = ['run', 'refreshMailboxes', 'startMailboxPass', 'processMailboxes', 'processPublication', 'reconcilePublication', 'reconcileFromRelays',
  'submitAndVerifyPublication', 'processOfflineRequest', 'sendOfflineGeneration', 'fetchSenderAcks',
  'receiveOffline', 'submitPendingOfflineAcks', 'pollContentChannel', 'retryPendingContent'];
const stamp = () => performance.timeOrigin + performance.now();

/** Test-only call graph: records no arguments, results, errors or participant identities.
 * Parent edges mean synchronous/asynchronous call ancestry, NOT a total dependency order.
 */
export function installForecastTasks(prototype: Record<string, any>, incarnation: number,
  emit: (task: ForecastTask) => void, onError: () => void = () => {}): { current: () => ForecastTask | undefined; restore: () => void } {
  const context = new AsyncLocalStorage<ForecastTask>();
  const originals = new Map<string, (...args: any[]) => Promise<unknown>>();
  const promiseOwners = new WeakMap<object, number>();
  let sequence = 0;
  const observe = (task: ForecastTask) => { try { emit(task); } catch { try { onError(); } catch { /* diagnostic failure cannot change runtime completion */ } } };
  for (const method of METHODS) {
    const original = prototype[method];
    if (typeof original !== 'function') continue;
    originals.set(method, original);
    prototype[method] = function(this: unknown, ...args: unknown[]) {
      const parent = context.getStore();
      const task: ForecastTask = { sequence: ++sequence, incarnation, parentSequence: parent?.sequence ?? null,
        method, trigger: method === 'refreshMailboxes' ? 'status' : method === 'run' ? (args[2] ? 'manual' : args[1] ? 'scheduled' : 'direct-or-open')
          : parent?.trigger ?? 'direct-or-open', startedAtMs: stamp() };
      observe(task);
      return context.run(task, () => {
        try {
          const result = original.apply(this, args);
          const owner=promiseOwners.get(result);
          if (owner !== undefined) task.awaitsTaskSequence=owner;
          else promiseOwners.set(result,task.sequence);
          // Observe the exact original promise; do not alter coalescing identity,
          // completion value, rejection or when caller continuations are attached.
          void result.then(() => observe({ ...task, finishedAtMs: stamp(), outcome: 'fulfilled' }),
            () => observe({ ...task, finishedAtMs: stamp(), outcome: 'rejected' }));
          return result;
        } catch (error) {
          observe({ ...task, finishedAtMs: stamp(), outcome: 'rejected' });
          throw error;
        }
      });
    };
  }
  return { current: () => context.getStore(), restore: () => { for (const [name, original] of originals) prototype[name] = original; } };
}

type Semantic = Pick<ClientHeldSemanticEvent, 'frameKind' | 'innerLayer' | 'observerRole' | 'phase' | 'direction' | 'trafficClass' | 'outcome' | 'frameBytes' | 'costs'> & Partial<Pick<ClientHeldSemanticEvent, 'operationKind' | 'observedAtMicros'>>;
type SizeSample = { messages: number; bytes: number; maximumBytes: number; histogram: Record<string, number> };
const empty = (): SizeSample => ({ messages: 0, bytes: 0, maximumBytes: 0, histogram: {} });
function sample(target: SizeSample, bytes: number) {
  target.messages++; target.bytes += bytes; target.maximumBytes = Math.max(target.maximumBytes, bytes);
  target.histogram[bytes] = (target.histogram[bytes] ?? 0) + 1;
}

/** Called only after the parent collector's bounded take(). Numeric scope IDs are local to one run. */
export class PrivateOperationForecast {
  private tasks = new Map<string, ForecastTask & { role: string }>();
  private methods = new Map<string, any>();
  private unscopedDesktopEvents = 0;
  private duplicateTaskStarts = 0;
  private missingTaskStarts = 0;
  private duplicateTaskTerminals = 0;
  private invalidMeasurements = 0;
  private id(role: string, value: {incarnation: number;sequence: number}) { return `${role}:${value.incarnation}:${value.sequence}`; }
  task(role: string, task: ForecastTask) {
    const key = this.id(role, task), prior = this.tasks.get(key);
    if (task.finishedAtMs === undefined && prior) this.duplicateTaskStarts++;
    if (task.finishedAtMs !== undefined && !prior) this.missingTaskStarts++;
    if (task.finishedAtMs !== undefined && prior?.finishedAtMs !== undefined) this.duplicateTaskTerminals++;
    this.tasks.set(key, { ...task, role });
  }
  scope(role: string, scope: ForecastScope) {
    const key = this.id(role, scope);
    let row = this.methods.get(key);
    if (!row) {
      row = { role, ...scope, signedRequest: empty(), signedResponse: empty(), admissionBytesWithinRequests: 0,
        phases: {} as Record<string, { events: number; bytes: number }>, terminalOutcomes: {} as Record<string, number> };
      this.methods.set(key, row);
    }
    return row;
  }
  outcome(role: string, result: ForecastScope & { startedAtMs: number; finishedAtMs: number; outcome: string }) {
    Object.assign(this.scope(role, result), { startedAtMs: result.startedAtMs, finishedAtMs: result.finishedAtMs, outcome: result.outcome });
  }
  semantic(role: string, event: Semantic, scope?: ForecastScope) {
    if (event.observerRole !== 'desktop-client') return;
    if (!scope) { this.unscopedDesktopEvents++; return; }
    const values=[event.frameBytes,event.costs.signedApplicationRequestBytes,event.costs.signedApplicationResponseBytes,event.costs.admissionCapabilityBytes];
    if (values.some(value => !Number.isSafeInteger(value) || value < 0)) { this.invalidMeasurements++; return; }
    const row = this.scope(role, scope);
    const phase = [event.operationKind ?? 'unknown',event.frameKind,event.innerLayer ?? 'none',event.phase,event.direction,event.trafficClass,event.outcome].join(':');
    row.phases[phase] ??= { events: 0, bytes: 0 };
    row.phases[phase].events++; row.phases[phase].bytes += event.frameBytes;
    if (event.observedAtMicros !== undefined && Number.isSafeInteger(event.observedAtMicros)) {
      const time=event.observedAtMicros / 1000;
      row.phases[phase].firstObservedAtMs = Math.min(row.phases[phase].firstObservedAtMs ?? time,time);
      row.phases[phase].lastObservedAtMs = Math.max(row.phases[phase].lastObservedAtMs ?? time,time);
    }
    if (event.frameKind === 'terminal') row.terminalOutcomes[event.outcome] = (row.terminalOutcomes[event.outcome] ?? 0) + 1;
    if (event.frameKind !== 'inner' || event.innerLayer !== 'signed-application') return;
    // SocketDiagnostics.inner emits local_only. The cost fields distinguish
    // decrypted request/response sizes; wire direction cannot classify them.
    if (event.costs.signedApplicationRequestBytes > 0) {
      sample(row.signedRequest,event.costs.signedApplicationRequestBytes);
      row.admissionBytesWithinRequests += event.costs.admissionCapabilityBytes;
    } else if (event.costs.signedApplicationResponseBytes > 0) sample(row.signedResponse,event.costs.signedApplicationResponseBytes);
    else this.invalidMeasurements++;
  }
  finish() {
    const tasks=[...this.tasks.values()], methods=[...this.methods.values()];
    const missingTaskTerminals=tasks.filter(t => t.finishedAtMs === undefined).length;
    const missingMethodTerminals=methods.filter(m => m.finishedAtMs === undefined).length;
    const missingParents=tasks.filter(t => t.parentSequence !== null && !this.tasks.has(this.id(t.role,{incarnation:t.incarnation,sequence:t.parentSequence}))).length
      + methods.filter(m => m.parentTaskSequence !== undefined && !this.tasks.has(this.id(m.role,{incarnation:m.incarnation,sequence:m.parentTaskSequence}))).length;
    return { enabled: tasks.length > 0 || methods.length > 0, qualifiedCoverage: false,
      boundary: 'Call ancestry and numeric desktop semantic sizes, not a physical ledger. Signed request includes admission; do not add nested sizes to raw DATA.',
      equality: 'logicalScopeGroup is equality of existing runtime request scope labels within one desktop incarnation; NOT signed-byte equality or dedup permission',
      unknown: ['unwrapped external status/API initiator', 'wall-time scheduling dependencies beyond call ancestry and observed shared promise ownership', 'per-method packet/ciphertext closure'],
      completeness: { missingTaskTerminals, missingMethodTerminals, missingParents, duplicateTaskStarts:this.duplicateTaskStarts,
        missingTaskStarts:this.missingTaskStarts, duplicateTaskTerminals:this.duplicateTaskTerminals,
        invalidMeasurements:this.invalidMeasurements, unscopedDesktopEvents:this.unscopedDesktopEvents }, tasks, methods };
  }
}
