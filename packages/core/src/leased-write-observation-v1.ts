import { createHash } from 'node:crypto';

/** An optional ACK message; old peers still exchange the original operation frame. */
const PREFIX = 'leased-write-current-v1:';

/** Call only after persistence and an actual current-publication read match the write. */
export function createLeasedWriteObservationV1(operationBytes: string): string {
  return PREFIX + createHash('sha256').update(operationBytes).digest('hex');
}

/**
 * This is a binding check, not authentication. Accept only inside the fresh,
 * authenticated private response for this write; a historical signed ACK is
 * not a new placement observation. Legacy messages require ordinary readback.
 */
export function verifyLeasedWriteObservationV1(message: string | undefined, operationBytes: string): boolean {
  if (!message?.startsWith(PREFIX)) return false;
  if (message !== createLeasedWriteObservationV1(operationBytes)) {
    throw new Error('Invalid current publication write observation');
  }
  return true;
}
