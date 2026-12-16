// Run with a Vite server: node --experimental-strip-types e2e/harness/coach-paused-check.ts
// Local browser fixture using the project demo data and mocked auth/AI.
// Free accounts cannot mount coaching or call AI; Pro accounts retain access.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const base = process.env.COACH_PREVIEW_URL || 'http://127.0.0.1:5176';
const out = '/tmp/ftj-free-review';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors: string[] = [];
  page.on('pageerror', error => { errors.push(error.message); console.error('Browser error:', error.message); });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    const modules: Record<string, string> = {
      '/src/contexts/auth-context.tsx': `export const useAuth = () => ({ user: { uid: 'coach-preview', metadata: {creationTime: '2025-01-01'} }, isDemo: location.search.includes("demo"), hadSession: true });`,
      '/src/contexts/pro-context.tsx': `import React from '/node_modules/.vite/deps/react.js'; const {useState, useCallback}=React;
        export const useProStatus = () => {
          const [quota, setQuota] = useState(() => JSON.parse(localStorage.getItem('fixture-server-review') || '{"review":{"remaining":1,"saved":null}}'));
          const updateFreeAiQuota = useCallback(q => { localStorage.setItem('fixture-server-review', JSON.stringify(q)); setQuota(q); }, []);
          return {isPro:location.search.includes("paid"), isLoading:false, hasAIAnalysisAccess:quota.review.remaining===1, hasAIAccess:location.search.includes("paid"), freeAiQuota:quota, updateFreeAiQuota};
        };`,
      '/src/contexts/settings-context.tsx': `export const useSettings = () => ({getCurrencySymbol: () => '$', formatCurrency: v => '$' + Number(v).toFixed(2), settings: {}});`,
      '/src/contexts/account-context.tsx': `export const useAccounts = () => ({activeAccount: {id: location.search.includes('other') ? 'other' : 'preview'}, isAllAccounts: false, scopeAccounts: [], isInScope: () => true});`,
      '/src/contexts/theme-presets.tsx': `export const useThemePresets = () => ({themeColors: {primary: '#f59e0b', profit: '#22c55e', loss: '#ef4444'}, alpha: (color, a) => color + a});`,
      '/src/hooks/use-demo-data.ts': `import { DEMO_TRADES } from '/src/data/demo-data.ts'; export const useDemoData = () => ({ getTrades: () => DEMO_TRADES.slice(0, Number(new URLSearchParams(location.search).get('count') ?? DEMO_TRADES.length)), isDemo: location.search.includes("demo") });`,
      '/src/hooks/use-streaming-ai.ts': `import React from '/node_modules/.vite/deps/react.js'; const {useState, useCallback}=React; import {getDemoAIResponse} from '/src/lib/demo-ai.ts';
        export const useStreamingAI = () => {
          const [meta, setMeta] = useState(null); const abort=useCallback(()=>{},[]);
          return {streamText:'', isStreaming:false, meta, abort, startStream:async (_endpoint, data, done)=> {
            window.aiCalls=(window.aiCalls||0)+1;
            const analysis=getDemoAIResponse('analysis',null);
            const usage={used:1,limit:1,remaining:0};
            const freeUsage={used:0,limit:0,remaining:0,review:{remaining:0,saved:{analysis,timestamp:Date.now(),period:data.period,scopeId:data.scopeId,tradeCount:data.trades.length}}};
            setMeta({usage,freeUsage}); done?.(); return analysis;
          }};
        };`,
      '/src/services/ai-assist.ts': `export const requestAIAssist = async () => { window.aiCalls = (window.aiCalls || 0) + 1; throw new Error('AI service unavailable in browser fixture'); };`,
      '/src/lib/analytics.ts': `export const trackEvent = (event, props) => { (window.coachEvents ||= []).push({event, props}); };`,
      '/src/lib/track-activity.ts': `export const trackGateHit = () => {}; export const trackActivity = () => {};`,
      '/src/components/ai-feedback.tsx': `export const AIFeedback = () => null;`,
      '/src/components/analysis-upgrade-offer.tsx': `export const AnalysisUpgradeOffer = () => null;`,
      '/src/components/blocks/footer-7.tsx': `export const Footer7 = () => null;`,
      '/src/components/blocks/testimonials-section.tsx': `export const TestimonialsSection = () => null;`,
      '/src/components/theme-toggle.tsx': `export const ThemeToggle = () => null;`,
    };
    if (modules[url.pathname]) return route.fulfill({ contentType: 'application/javascript', body: modules[url.pathname] });
    if (url.pathname === '/__coach-paused' || url.pathname === '/pricing') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;
      await import('/e2e/harness/free-review-fixture.tsx');
    </script></body></html>` });
    return route.continue();
  });
  if (process.env.DASHBOARD_REVIEW) {
    page.setDefaultTimeout(6000);
    const checkLayout = async (state: string) => {
      for (const width of [360, 1280]) {
        await page.setViewportSize({width, height: 900});
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.locator('main').screenshot({path: out + '/dashboard-' + state + '-' + width + '.png'});
      }
    };
    const url = base + '/__coach-paused?dashboard&count=';
    const calls = () => page.evaluate(() => (window as unknown as { aiCalls?: number }).aiCalls || 0);
    for (const count of [0, 2]) {
      await page.goto(url + count);
      await page.getByRole('progressbar').waitFor();
      assert.equal(await calls(), 0);
      assert.equal(await page.getByRole('button', {name: /free review/i}).count(), 0);
      await checkLayout('progress-' + count);
    }
    await page.goto(url + 3);
    const review = page.getByRole('button', {name: /get my free review/i});
    await review.waitFor();
    assert.equal(await calls(), 0);
    await checkLayout('ready');
    await review.click();
    const upgrade = page.getByRole('link', {name: /view pro plans/i});
    await upgrade.waitFor();
    assert.equal(await upgrade.getAttribute('href'), '/pricing?plan=monthly');
    assert.equal(await calls(), 1);
    await checkLayout('saved');
    await page.locator('summary').click();
    await checkLayout('expanded');
    await page.goto(url + 0);
    await upgrade.waitFor();
    assert.equal(await calls(), 0);
    assert.equal(await review.count(), 0);
    await page.goto(url + '3&other');
    await page.getByText(/saved in another account view/).waitFor();
    assert.equal(await page.locator('summary').count(), 0);
    assert.equal(await review.count(), 0);
    for (const mode of ['paid', 'demo']) {
      await page.goto(url + '3&' + mode);
      await page.getByText('Coach FTJ', {exact: true}).first().waitFor();
      assert.equal(await page.getByText(/saved review/i).count(), 0);
      assert.equal(await review.count(), 0);
      await checkLayout(mode);
    }
    assert.deepEqual(errors, []);
    console.log('PASS dashboard progression, one review, saved insights, pricing and mobile layouts');
  } else {
    await page.goto(`${base}/__coach-paused`);
    const button=page.getByRole('button',{name:'Get My Free Review', exact:true});
    await button.waitFor();
    await page.getByRole('combobox').click();
    await page.getByRole('option',{name:'All trades',exact:true}).click();
    for(const width of [360,1280]) {
      await page.setViewportSize({width,height:1000});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await page.screenshot({path:out+'/available-'+width+'.png'});
    }
    await button.click();
    await page.getByText('Saved review',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'New',exact:true}).count(),0);
    assert.equal(await page.getByRole('link',{name:'Continue with Pro'}).getAttribute('href'),'/pricing');
    assert.equal(await page.evaluate(()=>(window as unknown as {aiCalls:number}).aiCalls),1);
    // Clear the short-lived local analysis cache; the server fixture retains the saved review.
    await page.evaluate(()=>{for(const key of Object.keys(localStorage)) if(key.includes('ftj-ai-analysis-cache'))localStorage.removeItem(key);});
    await page.reload();
    await page.getByText('Saved review',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>(window as unknown as {aiCalls?:number}).aiCalls||0),0);
    for(const width of [360,1280]) {
      await page.setViewportSize({width,height:1000});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await page.screenshot({path:out+'/saved-'+width+'.png'});
    }
    console.log('PASS: one free review, no regeneration button, upgrade link, saved review restored without another AI call; mobile/desktop have no overflow.');
    assert.deepEqual(errors, []);
  }
} finally {
  await browser.close();
}
