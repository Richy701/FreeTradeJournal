// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  user: {} as Record<string, unknown>,
  quota: {} as Record<string, unknown>,
  create: vi.fn(),
  review: vi.fn(),
  transaction: vi.fn(),
  capture: vi.fn(),
}));
vi.mock('firebase-admin', () => {
  const ref = { collection: () => ref, doc: () => ref, get: async () => ({ exists: true, data: () => h.user }) };
  return {
    initializeApp: vi.fn(),
    firestore: Object.assign(() => ({ collection: () => ref, runTransaction: h.transaction }), { FieldValue: { serverTimestamp: () => 0 } }),
    auth: () => ({ verifyIdToken: async () => ({ uid: 'access-test' }) }),
  };
});
vi.mock('../src/free-ai-review', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/free-ai-review')>();
  return { ...actual, generateLifetimeReview: h.review };
});
vi.mock('openai', () => ({ default: class { chat = { completions: { create: h.create } }; } }));
vi.mock('posthog-node', () => ({ PostHog: class { captureImmediate = h.capture; captureException = vi.fn(); } }));

import { aiAssist, aiStream, analyzeTradesAI, getFreeAIQuota, parseScreenshot } from '../src/index';

const context = { auth: { uid: 'access-test', token: {} } } as never;
const features = ['coaching_tips', 'coach_chat', 'trade_review', 'journal_prompts', 'journal_review', 'journal_assist', 'risk_alert', 'goal_coach', 'position_check', 'strategy_tagger', 'prop_tracker', 'import_insight'];

beforeEach(() => {
  vi.stubEnv('OPENAI_API_KEY', 'test-key-no-network');
  vi.clearAllMocks();
  h.review.mockImplementation(async (_db, _uid, details, generate) => ({ ...details, analysis: await generate(), timestamp: 1 }));
  h.user = {};
  h.quota = {};
  h.capture.mockResolvedValue(undefined);
  h.create.mockResolvedValue({ choices: [{ message: { content: 'Test response' } }], usage: {} });
  h.transaction.mockImplementation(async callback => callback({
    get: async () => ({ data: () => h.quota }), set: vi.fn(),
  }));
});
afterEach(() => vi.unstubAllEnvs());

describe('Pro-only coaching endpoints', () => {
  it.each(features)('rejects a free callable %s before using quota or calling AI', async type => {
    await expect(aiAssist.run({ type, payload: { mode: 'onSave' } }, context)).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringContaining('requires Pro') });
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
  });
  it('validates a free analysis before claiming the sample', async () => {
    await expect(analyzeTradesAI.run({}, context)).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
  });
  it.each(features)('rejects free streaming %s before starting a response', async type => {
    const req = { method: 'POST', headers: { authorization: 'Bearer test' }, body: { endpoint: type === 'analysis' ? 'analysis' : 'assist', data: { type, payload: { mode: 'onSave' } } }, on: vi.fn() };
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), set: vi.fn(), setHeader: vi.fn(), write: vi.fn(), end: vi.fn() };
    await aiStream(req as never, res as never);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: expect.stringContaining('requires Pro') });
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
    expect(res.write).not.toHaveBeenCalled();
  });
  it.each([{ isPro: true }, { role: 'dev' }, { trialProExpiresAt: '2099-01-01T00:00:00Z' }, { referralProExpiresAt: '2099-01-01T00:00:00Z' }])('retains existing Pro entitlement %j', async user => {
    h.user = user;
    await aiAssist.run({ type: 'coaching_tips', payload: {} }, context);
    expect(h.create).toHaveBeenCalledOnce();
  });
  it('keeps free trade screenshot imports', async () => {
    h.create.mockResolvedValue({ choices: [{ message: { content: JSON.stringify({ trades: [], warnings: [] }) } }], usage: {} });
    await parseScreenshot.run({ image: 'test-image', mimeType: 'image/png', importType: 'trades' }, context);
    expect(h.create).toHaveBeenCalledOnce();
  });
  it('reports no free coaching credits, including for old quota records', async () => {
    h.user = { month: new Date().toISOString().slice(0, 7), coaching: 1, utility: 3 };
    await expect(getFreeAIQuota.run({}, context)).resolves.toMatchObject({ limit: 0, remaining: 0, utility: { limit: 0, remaining: 0 } });
  });
});

const sampleRequest = { trades: Array.from({ length: 3 }, () => ({ symbol: 'EURUSD', side: 'long', entryPrice: 1, exitPrice: 2, lotSize: 1, pnl: 1, entryTime: '2026-12-01', exitTime: '2026-12-02' })), period: 'all', scopeId: 'account-one' };
it('routes the free callable through the shared lifetime review and returns the saved result', async () => {
  const result = await analyzeTradesAI.run(sampleRequest, context);
  expect(h.review).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ analysis: 'Test response', freeUsage: { review: { remaining: 0, saved: { scopeId: 'account-one', tradeCount: 3 } } } });
});
it('routes free analysis streaming through the same lifetime review', async () => {
  const req = { method: 'POST', headers: { authorization: 'Bearer test' }, body: { endpoint: 'analysis', data: sampleRequest } };
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), set: vi.fn(), write: vi.fn(), end: vi.fn() };
  await aiStream(req as never, res as never);
  expect(h.review).toHaveBeenCalledOnce();
  expect(res.write.mock.calls.map(c => c[0]).join('')).toContain('"remaining":0');
  expect(res.end).toHaveBeenCalledOnce();
});
