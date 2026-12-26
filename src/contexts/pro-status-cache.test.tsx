import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProProvider, useProStatus } from './pro-context';

type Snap = { exists: () => boolean; data?: () => Record<string, unknown>; metadata?: { fromCache: boolean } };
const h = vi.hoisted(() => ({ user: { uid: 'returning' }, answer: null as null | ((snap: Snap) => void) }));
vi.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ user: h.user, isDemo: false, loading: false, hadSession: true }) }));
vi.mock('@/lib/firebase-lazy', () => ({ getFirebaseFirestore: async () => ({}), getFirebaseFunctions: async () => ({}) }));
// The database stays silent until a test calls h.answer
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), onSnapshot: (_ref: unknown, cb: (snap: Snap) => void) => { h.answer = cb; return () => {}; } }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => async () => ({ data: null }) }));
vi.mock('@/lib/stripe', () => ({ redirectToCheckout: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const KEY = 'user_returning_proEntitlements';
const DAY = 86_400_000;
let root: Root;
let status: ReturnType<typeof useProStatus>;
function Probe() { status = useProStatus(); return null; }
const open = async () => {
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<ProProvider><Probe /></ProProvider>));
  await vi.waitFor(() => expect(h.answer).not.toBeNull());
};
const remember = (value: object) => localStorage.setItem(KEY, JSON.stringify(value));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  h.answer = null;
  localStorage.setItem('user_returning_onboardingCompleted', 'true');
});
afterEach(() => act(() => root.unmount()));

it('does not wait for the database when the account was recently confirmed Free', async () => {
  remember({ trial: null, referral: null, dev: false, free: true, _cachedAt: Date.now() });
  await open();
  expect(status.isLoading).toBe(false);
  expect(status.isPro).toBe(false);
});
it('opens a remembered trial as Pro straight away', async () => {
  remember({ trial: '2099-01-01T00:00:00Z', referral: null, dev: false, _cachedAt: Date.now() });
  await open();
  expect(status.isLoading).toBe(false);
  expect(status.isPro).toBe(true);
});
it.each([
  ['nothing is remembered', null],
  ['the memory predates timestamps', { trial: null, referral: null, dev: false }],
  ['the memory is over a week old', { trial: null, referral: null, dev: false, free: true, _cachedAt: Date.now() - 8 * DAY }],
  ['a remembered trial has since ended', { trial: '2020-01-01T00:00:00Z', referral: null, dev: false, _cachedAt: Date.now() }],
])('still waits when %s', async (_name, value) => {
  if (value) remember(value);
  await open();
  expect(status.isLoading).toBe(true);
});
it('still waits when Free is remembered but this device has no journal data to show', async () => {
  localStorage.removeItem('user_returning_onboardingCompleted');
  remember({ trial: null, referral: null, dev: false, free: true, _cachedAt: Date.now() });
  await open();
  expect(status.isLoading).toBe(true);
});
it('switches to Pro when the database says the remembered Free status is out of date', async () => {
  remember({ trial: null, referral: null, dev: false, free: true, _cachedAt: Date.now() });
  await open();
  await act(async () => h.answer?.({ exists: () => true, data: () => ({ subscription: { status: 'active' } }) }));
  expect(status.isPro).toBe(true);
  expect(JSON.parse(localStorage.getItem(KEY)!).free).toBe(false);
});
it('remembers Free once the database confirms it', async () => {
  await open();
  await act(async () => h.answer?.({ exists: () => true, data: () => ({}) }));
  expect(status.isLoading).toBe(false);
  expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ free: true });
});
it('keeps a remembered subscription when the database never answers', async () => {
  localStorage.setItem('user_returning_proStatus', JSON.stringify({ status: 'active', _cachedAt: Date.now() }));
  await open();
  // What Firestore reports after its offline timeout
  await act(async () => h.answer?.({ exists: () => false, metadata: { fromCache: true } }));
  expect(status.isPro).toBe(true);
  expect(localStorage.getItem('user_returning_proStatus')).not.toBeNull();
  expect(localStorage.getItem(KEY) ?? '').not.toContain('"free":true');
});
