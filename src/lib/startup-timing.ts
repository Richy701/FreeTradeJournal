import { trackEvent } from '@/lib/analytics';

type Step = 'app_code' | 'signed_in' | 'plan_confirmed';

// Where this page load began, read before the router can redirect.
const startPath = typeof location === 'undefined' ? '' : location.pathname;
const returning = (() => {
  try { return localStorage.getItem('ftj-had-session') === '1'; } catch { return false; }
})();
const marks: Partial<Record<Step, number>> = {};
let hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
let reported = false;

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { hidden = true; }, { once: true });
}

/** Milliseconds since the page load began, first occurrence only. */
export function markStartup(step: Step): void {
  marks[step] ??= Math.round(performance.now());
}

/**
 * One event per page load saying where a returning user's wait went. Skips
 * loads that started elsewhere, sat in a background tab, or included a sign-in,
 * since those times are the person's and not ours.
 */
export function reportDashboardReady(): void {
  if (reported) return;
  reported = true;
  if (hidden || !returning || marks.signed_in === undefined) return;
  if (!['/', '/dashboard'].includes(startPath)) return;
  trackEvent('dashboard_ready', {
    start_path: startPath,
    ready_ms: Math.round(performance.now()),
    app_code_ms: marks.app_code,
    signed_in_ms: marks.signed_in,
    // Absent when the dashboard opened on a remembered plan
    plan_confirmed_ms: marks.plan_confirmed,
  });
}
