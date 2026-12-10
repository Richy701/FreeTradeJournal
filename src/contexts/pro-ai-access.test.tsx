import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProProvider, useProStatus } from './pro-context';

const h = vi.hoisted(() => ({ user: { uid: 'pro-access-test' }, data: {} as Record<string, unknown>, snapshot: null as null | ((snap: unknown) => void) }));
vi.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ user: h.user, isDemo: false, loading: false, hadSession: true }) }));
vi.mock('@/lib/firebase-lazy', () => ({ getFirebaseFirestore: async () => ({}), getFirebaseFunctions: async () => ({}) }));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), onSnapshot: (_ref: unknown, callback: (snap: unknown) => void) => { h.snapshot = callback; callback({ exists: () => true, data: () => h.data }); return () => {}; } }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => async () => ({ data: { used: 0, limit: 5, remaining: 5, utility: { used: 0, limit: 20, remaining: 20 } } }) }));
vi.mock('@/lib/stripe', () => ({ redirectToCheckout: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/utils/user-storage', () => ({ UserStorage: { getItem: (_uid: string, key: string) => localStorage.getItem(key), setItem: (_uid: string, key: string, value: string) => localStorage.setItem(key, value), removeItem: (_uid: string, key: string) => localStorage.removeItem(key) } }));
let root: Root;
let access: ReturnType<typeof useProStatus>;
function Probe() { access = useProStatus(); return null; }
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear(); sessionStorage.clear(); h.data = {}; h.snapshot = null;
  root = createRoot(document.createElement('div'));
});
afterEach(() => act(() => root.unmount()));
async function mount() {
  await act(async () => root.render(<ProProvider><Probe /></ProProvider>));
  await vi.waitFor(() => expect(access.isLoading).toBe(false));
}
it('ignores old free credits in storage and in a stale server response', async () => {
  localStorage.setItem('freeAiQuota', JSON.stringify({ month: new Date().toISOString().slice(0, 7), quota: { limit: 5, remaining: 5 } }));
  await mount();
  expect(access.hasAIAnalysisAccess).toBe(false);
  expect(access.hasAIAccess).toBe(false);
  expect(access.hasAutoAIAccess).toBe(false);
  expect(access.hasUtilityAIAccess).toBe(false);
  expect(access.freeAiQuota?.remaining).toBe(0);
});
it.each([{ subscription: { status: 'active', planType: 'monthly' } }, { subscription: { status: 'active', planType: 'lifetime' } }, { role: 'dev' }, { trialProExpiresAt: '2099-01-01T00:00:00Z' }, { referralProExpiresAt: '2099-01-01T00:00:00Z' }])('keeps entitled coaching access for %j', async data => {
  h.data = data;
  await mount();
  expect(access.hasAIAccess).toBe(true);
  expect(access.hasAutoAIAccess).toBe(true);
  await act(async () => h.snapshot?.({ exists: () => true, data: () => ({}) }));
  expect(access.hasAIAccess).toBe(false);
  expect(access.hasAutoAIAccess).toBe(false);
});

it('grants only analysis for the lifetime sample and closes it after success', async () => {
  await mount();
  await act(async () => access.updateFreeAiQuota({ used: 0, limit: 0, remaining: 0, review: { remaining: 1, saved: null } }));
  expect(access.hasAIAnalysisAccess).toBe(true);
  expect(access.hasAIAccess).toBe(false);
  expect(access.hasAutoAIAccess).toBe(false);
  await act(async () => access.updateFreeAiQuota({ used: 0, limit: 0, remaining: 0, review: { remaining: 0, saved: null } }));
  expect(access.hasAIAnalysisAccess).toBe(false);
});
