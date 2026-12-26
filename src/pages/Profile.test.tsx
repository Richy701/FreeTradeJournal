// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ user: null as null | { email: string; emailVerified: boolean; metadata: object } }))
vi.mock('react-router-dom', () => ({
  Navigate: ({ to }: { to: string }) => <div>redirect {to}</div>,
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
}))
vi.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ user: h.user, logout: vi.fn() }) }))
vi.mock('@/contexts/theme-presets', () => ({
  useThemePresets: () => ({ themeColors: { primary: '#d97706' }, alpha: (c: string) => c }),
}))
vi.mock('@/contexts/settings-context', () => ({ useSettings: () => ({ formatCurrency: String }) }))
vi.mock('@/hooks/use-demo-data', () => ({ useDemoData: () => ({ getTrades: () => [] }) }))
vi.mock('@/hooks/use-demo-guard', () => ({ useDemoGuard: () => () => false }))
vi.mock('@/hooks/use-logging-streak', () => ({ useLoggingStreak: () => ({ streak: 0 }) }))
vi.mock('@/utils/user-storage', () => ({
  useUserStorage: () => ({ getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() }),
}))
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }))
vi.mock('@/components/app-footer', () => ({ AppFooter: () => null }))

import Profile from './Profile'

it('survives signing out while the page is open', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const box = document.createElement('div')
  const root = createRoot(box)
  h.user = { email: 'trader@example.com', emailVerified: true, metadata: {} }
  await act(async () => root.render(<Profile />))
  expect(box.textContent).toContain('Profile')
  h.user = null
  await act(async () => root.render(<Profile />))
  expect(box.textContent).toBe('redirect /login')
  await act(async () => root.unmount())
})
