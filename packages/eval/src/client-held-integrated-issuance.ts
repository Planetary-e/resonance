import { setImmediate } from 'node:timers/promises';

/** Share the evaluator thread with the relay proxies. Each requester queues just
 * its next real blind-token operation, so a large wallet cannot monopolize I/O. */
export class IntegratedIssuanceQueue {
  private tail: Promise<void> = Promise.resolve();

  async issue(count: number, issueOne: () => Promise<string>, signal?: AbortSignal): Promise<string[]> {
    const tokens: string[] = [];
    while (tokens.length < count) {
      signal?.throwIfAborted();
      const work = this.tail.then(async () => {
        await setImmediate(undefined, { signal });
        return issueOne();
      });
      this.tail = work.then(() => {}, () => {});
      tokens.push(await work);
    }
    signal?.throwIfAborted();
    return tokens;
  }
}
