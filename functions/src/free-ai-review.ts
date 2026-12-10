import type { firestore } from 'firebase-admin';
import { https } from 'firebase-functions';
import { randomUUID } from 'crypto';

export interface SavedFreeReview {
  analysis: string;
  timestamp: number;
  period: string;
  scopeId: string;
  tradeCount: number;
}

// Longer than the deployed request timeout. A crashed request can be retried.
const LEASE_MS = 10 * 60 * 1000;
export function reviewAllowance(data: firestore.DocumentData | undefined) {
  return { remaining: data?.reviewUsed || Number(data?.reviewReservedUntil) > Date.now() ? 0 : 1 };
}

export async function generateLifetimeReview(
  db: firestore.Firestore,
  uid: string,
  details: Pick<SavedFreeReview, 'period' | 'scopeId' | 'tradeCount'>,
  generate: () => Promise<string>,
): Promise<SavedFreeReview> {
  const meta = db.collection('users').doc(uid).collection('meta');
  const usage = meta.doc('freeAiUsage');
  const saved = meta.doc('freeAiReview');
  const reservation = randomUUID();
  await db.runTransaction(async tx => {
    const data = (await tx.get(usage)).data();
    if (data?.reviewUsed) throw new https.HttpsError('permission-denied', 'Your free review has been used. Upgrade to Pro for further reviews.');
    if (!reviewAllowance(data).remaining) throw new https.HttpsError('resource-exhausted', 'Your free review is already being generated. Please wait and refresh.');
    tx.set(usage, { reviewReservation: reservation, reviewReservedUntil: Date.now() + LEASE_MS }, { merge: true });
  });
  try {
    const analysis = await generate();
    if (!analysis.trim()) throw new Error('Empty AI review');
    const result = { ...details, analysis, timestamp: Date.now() };
    await db.runTransaction(async tx => {
      const data = (await tx.get(usage)).data();
      if (data?.reviewReservation !== reservation || data.reviewUsed) throw new Error('Review reservation changed');
      tx.set(saved, result);
      tx.set(usage, { reviewUsed: true, reviewReservedUntil: 0 }, { merge: true });
    });
    return result;
  } catch (error) {
    await db.runTransaction(async tx => {
      const data = (await tx.get(usage)).data();
      if (data?.reviewReservation === reservation && !data.reviewUsed) {
        tx.set(usage, { reviewReservedUntil: 0 }, { merge: true });
      }
    });
    throw error;
  }
}
