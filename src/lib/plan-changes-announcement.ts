/** The one-review policy went live on 10 December 2026. */
export const AI_PLAN_CHANGED_AT = Date.parse('2026-12-10T17:43:00Z');
export const PLAN_CHANGES_ANNOUNCEMENT_ENDS_AT = AI_PLAN_CHANGED_AT + 30 * 24 * 60 * 60 * 1000;

export function isPlanChangesAudience(opts: {
  uid: string | undefined;
  isDemo: boolean;
  isPayingPro: boolean;
  accountCreatedAt: number | null;
}): boolean {
  if (!opts.uid || opts.isDemo || opts.isPayingPro) return false;
  if (Date.now() < AI_PLAN_CHANGED_AT || Date.now() > PLAN_CHANGES_ANNOUNCEMENT_ENDS_AT) return false;
  return !!opts.accountCreatedAt && opts.accountCreatedAt < AI_PLAN_CHANGED_AT;
}

// Separate from the retired trial/lifetime notice. One display per user/browser.
const seenKeyFor = (uid: string | undefined) => `ai-plan-change-20261210-seen-${uid || 'anon'}`;
export function hasSeenPlanChanges(uid: string | undefined): boolean {
  try { return localStorage.getItem(seenKeyFor(uid)) === 'true'; }
  catch { return true; }
}
export function markPlanChangesSeen(uid: string | undefined): void {
  try { localStorage.setItem(seenKeyFor(uid), 'true'); } catch { /* Storage can be blocked. */ }
}
export function isPlanChangesPending(uid: string | undefined): boolean {
  return Date.now() >= AI_PLAN_CHANGED_AT && Date.now() <= PLAN_CHANGES_ANNOUNCEMENT_ENDS_AT && !hasSeenPlanChanges(uid);
}
