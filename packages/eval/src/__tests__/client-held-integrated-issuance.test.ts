import { expect, it } from 'vitest';
import { IntegratedIssuanceQueue } from '../client-held-integrated-issuance.js';

it('shares turns across wallets and retains every issued token exactly once', async () => {
  const queue = new IntegratedIssuanceQueue(), order: string[] = [];
  const issue = (name: string) => async () => {
    order.push(name);
    return name + order.length;
  };
  const [a, b] = await Promise.all([queue.issue(3, issue('a')), queue.issue(2, issue('b'))]);
  expect(order).toEqual(['a', 'b', 'a', 'b', 'a']);
  expect([...a, ...b]).toEqual(['a1', 'a3', 'a5', 'b2', 'b4']);
});

it('skips cancelled queued work and continues after an issuer failure', async () => {
  const queue = new IntegratedIssuanceQueue(), abort = new AbortController();
  const failed = queue.issue(3, async () => { abort.abort(); throw Error('issuance failed'); });
  let attempted = 0;
  const cancelled = queue.issue(3, async () => { attempted++; return 'unreachable'; }, abort.signal);
  const survived = queue.issue(1, async () => 'valid');
  const results = await Promise.allSettled([failed, cancelled, survived]);
  expect(results.map(x => x.status)).toEqual(['rejected', 'rejected', 'fulfilled']);
  expect(attempted).toBe(0);
  expect(await survived).toEqual(['valid']);
});
