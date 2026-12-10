import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProGate } from './pro-gate';

const h = vi.hoisted(() => ({ isPro: false, isDemo: false, mounted: vi.fn() }));
vi.mock('@/contexts/pro-context', () => ({ useProStatus: () => ({ isPro: h.isPro, isLoading: false, hasAIAccess: true, freeAiQuota: { remaining: 5, limit: 5 } }) }));
vi.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ isDemo: h.isDemo }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/lib/track-activity', () => ({ trackGateHit: vi.fn() }));
let root: Root;
let container: HTMLDivElement;
function AutoCoaching() {
  useEffect(() => { h.mounted(); }, []);
  return <button>Generate coaching</button>;
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  h.isPro = false; h.isDemo = false; h.mounted.mockClear();
  container = document.createElement('div'); root = createRoot(container);
});
afterEach(() => act(() => root.unmount()));
function render(completedAIResult = false) {
  act(() => root.render(<MemoryRouter><ProGate featureName="AI Trade Analysis" completedAIResult={completedAIResult}><AutoCoaching /></ProGate></MemoryRouter>));
}
it('does not mount or expose coaching controls to free users even with stale credits', () => {
  render();
  expect(h.mounted).not.toHaveBeenCalled();
  expect(container.querySelector('button')).toBeNull();
  expect(container.querySelector('a')?.getAttribute('href')).toBe('/pricing');
  expect(container.textContent).not.toMatch(/free.*runs|resets next month/i);
});
it.each(['pro', 'demo'])('preserves %s access', tier => {
  h.isPro = tier === 'pro'; h.isDemo = tier === 'demo'; render();
  expect(h.mounted).toHaveBeenCalledOnce();
});
it('keeps an already generated result readable', () => {
  act(() => root.render(<MemoryRouter><ProGate featureName="AI Trade Analysis" completedAIResult><p>Saved review</p></ProGate></MemoryRouter>));
  expect(container.textContent).toBe('Saved review');
});
