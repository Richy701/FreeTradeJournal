/**
 * Fetch the app shell and dashboard as soon as our code runs, for people who
 * were signed in last time. Otherwise these requests only start once sign-in
 * has finished. Failures are ignored: the real import retries and heals.
 */
export function preloadSignedInApp(): void {
  try {
    if (localStorage.getItem('ftj-had-session') !== '1') return;
  } catch {
    return;
  }
  if (!['/', '/dashboard'].includes(location.pathname)) return;
  void import('@/components/Layout').catch(() => undefined);
  void import('@/pages/Dashboard').catch(() => undefined);
}
