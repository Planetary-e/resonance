import {
  classifyDiagnosticObserverFailure,
  diagnosticObserverOverheadMicros,
  type ClientHeldSemanticEvent,
} from '@resonance/core';

export class IntegratedSemanticEventSink {
  private readonly events: ClientHeldSemanticEvent[] = [];
  private readonly errors: string[] = [];
  private overflow = false;

  constructor(private readonly capacity = 65_536) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error('Invalid diagnostic event capacity');
  }

  readonly record = (event: ClientHeldSemanticEvent): void => {
    if (this.events.length >= this.capacity) {
      this.overflow = true;
      return;
    }
    this.events.push(event);
  };

  readonly recordError = (error: unknown): void => {
    if (this.errors.length < 128) this.errors.push(classifyDiagnosticObserverFailure(error));
    else this.overflow = true;
  };

  snapshot() {
    return {
      events: this.events.map(event => ({ ...event })),
      overflow: this.overflow,
      observerErrors: [...this.errors],
      observerOverheadMicros: diagnosticObserverOverheadMicros(),
      evidenceFailed: this.overflow || this.errors.length > 0,
    };
  }
}
