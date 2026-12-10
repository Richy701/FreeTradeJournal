// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import type { firestore } from 'firebase-admin';
import { generateLifetimeReview, reviewAllowance } from '../src/free-ai-review';
import { mergeFreeAiUsage } from '../src/free-allowance';

const docs = new Map<string, Record<string, unknown>>();
let queue = Promise.resolve();
function ref(path: string): unknown {
  return { path, collection: (name: string) => ref(`${path}/${name}`), doc: (name: string) => ref(`${path}/${name}`) };
}
const db = {
  collection: (name: string) => ref(name),
  runTransaction: (callback: (tx: unknown) => Promise<unknown>) => {
    const run = queue.then(() => callback({
      get: async (r: { path: string }) => ({ data: () => docs.get(r.path) }),
      set: (r: { path: string }, data: Record<string, unknown>, options?: { merge: boolean }) => docs.set(r.path, { ...(options?.merge ? docs.get(r.path) : {}), ...data }),
    }));
    queue = run.then(() => undefined, () => undefined);
    return run;
  },
} as unknown as firestore.Firestore;
const usagePath = 'users/test/meta/freeAiUsage';
const details = { period: 'all', scopeId: 'trading-account', tradeCount: 12 };
const run = (generate: () => Promise<string>) => generateLifetimeReview(db, 'test', details, generate);
beforeEach(() => { docs.clear(); queue = Promise.resolve(); });

it('saves the review and consumes one lifetime sample regardless of month', async () => {
  docs.set(usagePath, { month: '2020-01', coaching: 5 });
  const generate = vi.fn().mockResolvedValue('Personalised review');
  const result = await run(generate);
  expect(docs.get('users/test/meta/freeAiReview')).toEqual(result);
  expect(result).toMatchObject({ ...details, analysis: 'Personalised review' });
  expect(reviewAllowance(docs.get(usagePath)).remaining).toBe(0);
  await expect(run(generate)).rejects.toMatchObject({ code: 'permission-denied' });
  expect(generate).toHaveBeenCalledOnce();
});
it('allows only one concurrent caller to reach the model', async () => {
  let finish!: (value: string) => void;
  const generate = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
  const first = run(generate);
  await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce());
  await expect(run(generate)).rejects.toMatchObject({ code: 'resource-exhausted' });
  finish('Saved review'); await first;
  expect(generate).toHaveBeenCalledOnce();
});
it.each(['failure', 'empty'])('releases the sample after an AI %s', async mode => {
  await expect(run(async () => { if (mode === 'failure') throw Error('Model failed'); return ''; })).rejects.toThrow();
  expect(reviewAllowance(docs.get(usagePath)).remaining).toBe(1);
  await expect(run(async () => 'Successful retry')).resolves.toMatchObject({ analysis: 'Successful retry' });
});
it('lets an expired reservation retry after a server crash', async () => {
  docs.set(usagePath, { reviewReservedUntil: Date.now() - 1, reviewReservation: 'old' });
  await expect(run(async () => 'Recovered review')).resolves.toMatchObject({ analysis: 'Recovered review' });
});
it('carries the used marker through the existing delete-and-resignup protection without retaining the review', () => {
  expect(mergeFreeAiUsage({ reviewUsed: true, month: '2020-01' }, {}, '2099-02', '2099-02-01')).toMatchObject({ reviewUsed: true });
});
