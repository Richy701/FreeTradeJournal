// Run with a Vite server: node --experimental-strip-types e2e/harness/coach-paused-check.ts
// Local browser fixture using the project demo data and mocked auth/AI.
// Free accounts cannot mount coaching or call AI; Pro accounts retain access.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const base = process.env.COACH_PREVIEW_URL || 'http://127.0.0.1:5176';
const out = '/tmp/ftj-plan-notice';
mkdirSync(out, { recursive: true });
let mode: 'free' | 'pro' | 'new' | 'demo' = 'free';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors: string[] = [];
  page.on('pageerror', error => { errors.push(error.message); console.error('Browser error:', error.message); });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    const modules: Record<string, string> = {
      '/src/contexts/auth-context.tsx': `export const useAuth = () => ({ user: { uid: 'notice-${mode}', metadata: {creationTime: '${mode === 'new' ? '2026-12-11' : '2025-01-01'}'} }, isDemo: ${mode === 'demo'}, hadSession: true });`,
      '/src/contexts/pro-context.tsx': `export const useProStatus = () => ({ isPro: ${mode === 'pro'}, isLoading: false, hasAIAccess: ${mode === 'pro'}, hasAutoAIAccess: ${mode === 'pro'}, freeAiQuota: null, updateFreeAiQuota: () => {}, subscription: null, openCheckout: async () => {} });`,
      '/src/contexts/settings-context.tsx': `export const useSettings = () => ({getCurrencySymbol: () => '$', formatCurrency: v => '$' + Number(v).toFixed(2), settings: {}});`,
      '/src/contexts/account-context.tsx': `export const useAccounts = () => ({activeAccount: {id: 'preview'}, isAllAccounts: false, scopeAccounts: [], isInScope: () => true});`,
      '/src/contexts/theme-presets.tsx': `export const useThemePresets = () => ({themeColors: {primary: '#f59e0b', profit: '#22c55e', loss: '#ef4444'}, alpha: (color, a) => color + a});`,
      '/src/hooks/use-demo-data.ts': `import { DEMO_TRADES } from '/src/data/demo-data.ts'; export const useDemoData = () => ({ getTrades: () => DEMO_TRADES, isDemo: false });`,
      '/src/hooks/use-streaming-ai.ts': `export const useStreamingAI = () => ({streamText: '', isStreaming: false, meta: null, abort: () => {}, startStream: () => {} });`,
      '/src/services/ai-assist.ts': `export const requestAIAssist = async () => { window.aiCalls = (window.aiCalls || 0) + 1; throw new Error('AI service unavailable in browser fixture'); };`,
      '/src/lib/analytics.ts': `export const trackEvent = (event, props) => { (window.coachEvents ||= []).push({event, props}); };`,
      '/src/lib/track-activity.ts': `export const trackGateHit = () => {}; export const trackActivity = () => {};`,
      '/src/components/blocks/footer-7.tsx': `export const Footer7 = () => null;`,
      '/src/components/blocks/testimonials-section.tsx': `export const TestimonialsSection = () => null;`,
      '/src/components/theme-toggle.tsx': `export const ThemeToggle = () => null;`,
    };
    if (modules[url.pathname]) return route.fulfill({ contentType: 'application/javascript', body: modules[url.pathname] });
    if (url.pathname === '/__coach-paused' || url.pathname === '/pricing') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;
      await import('/e2e/harness/plan-notice-fixture.tsx');
    </script></body></html>` });
    return route.continue();
  });
  await page.goto(`${base}/__coach-paused?blocked=1`);
  const notice=page.getByRole('dialog',{name:'We’ve reduced the free AI allowance'});
  await page.getByRole('dialog',{name:'Existing dialog'}).waitFor();
  await page.waitForTimeout(1800);
  assert.equal(await notice.count(),0,'Notice must wait for the existing task');
  await page.getByRole('button',{name:'Finish existing task'}).click();
  await notice.waitFor();
  for(const width of [360,1280]) {
    await page.setViewportSize({width,height:800});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.screenshot({path:out+'/notice-'+width+'-dark.png'});
  }
  await page.evaluate(()=>document.documentElement.classList.remove('dark'));
  await page.screenshot({path:out+'/notice-1280-light.png'});
  await page.getByRole('button',{name:'Got it',exact:true}).click();
  await page.goto(base+'/__coach-paused');
  await page.waitForTimeout(1800);
  assert.equal(await notice.count(),0,'Notice must stay dismissed');
  for (const next of ['pro','new','demo'] as const) {
    mode=next;
    await page.reload();
    await page.waitForTimeout(1800);
    assert.equal(await notice.count(),0,'No notice for '+mode);
  }
  console.log('PASS: existing free account shown once; waits for other dialogs; Pro/new/demo excluded; mobile/desktop no overflow.');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
