// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'

const trackEvent = vi.hoisted(() => vi.fn())
vi.mock('@/lib/analytics', () => ({ trackEvent }))

const load = async (path: string, returning: boolean) => {
  vi.resetModules()
  history.replaceState({}, '', path)
  localStorage.clear()
  if (returning) localStorage.setItem('ftj-had-session', '1')
  return import('./startup-timing')
}
beforeEach(() => trackEvent.mockReset())

it('reports a returning user’s dashboard load once', async () => {
  const t = await load('/dashboard', true)
  t.markStartup('signed_in')
  t.reportDashboardReady()
  t.reportDashboardReady()
  expect(trackEvent).toHaveBeenCalledTimes(1)
  expect(trackEvent).toHaveBeenCalledWith('dashboard_ready', expect.objectContaining({ start_path: '/dashboard', ready_ms: expect.any(Number) }))
})
it.each([
  ['the person signed in during this load', '/', false],
  ['the load began on another page', '/pricing', true],
])('stays quiet when %s', async (_name, path, returning) => {
  const t = await load(path, returning)
  t.markStartup('signed_in')
  t.reportDashboardReady()
  expect(trackEvent).not.toHaveBeenCalled()
})
