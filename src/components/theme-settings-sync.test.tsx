import { act, Component, useEffect, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Link } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sync = vi.hoisted(() => ({ notify: () => {} }))
vi.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ user: { uid: 'u1' }, isDemo: false }) }))
vi.mock('@/contexts/account-context', () => ({ useAccounts: () => ({ activeAccount: null }) }))
vi.mock('@/hooks/use-demo-guard', () => { const allow = () => false; return { useDemoGuard: () => allow } })
vi.mock('@/contexts/sync-context', () => ({
  onSyncChange: (listener: () => void) => { sync.notify = listener; return () => {} },
}))

import { ThemePresetsProvider, useThemePresets } from '@/contexts/theme-presets'
import { SettingsProvider, useSettings } from '@/contexts/settings-context'
import { Tooltip, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { ThemeSettingsSync } from './theme-settings-sync'

let theme: ReturnType<typeof useThemePresets>
let saved: ReturnType<typeof useSettings>['settings']['theme']
let caught: Error | null
let onColor: ((color: string) => void) | null
let root: Root

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) { caught = error }
  render() { return this.state.failed ? null : this.props.children }
}

// The tooltip link matters: its ref updates during commit are what turn an
// endless colour swap into React's "Maximum update depth" crash.
function App() {
  theme = useThemePresets()
  saved = useSettings().settings.theme
  const color = theme.customColors.primary
  useEffect(() => { onColor?.(color) }, [color])
  return <TooltipProvider><Tooltip><TooltipTrigger asChild><Link to="/x">x</Link></TooltipTrigger></Tooltip></TooltipProvider>
}

const pick = (primary: string) => theme.setCustomColors({ primary })

// What the sync engine does: write the other device's value, then notify.
function arriveFromOtherDevice(primary: string) {
  const key = Object.keys(localStorage).find((k) => k.endsWith('settings'))!
  const stored = JSON.parse(localStorage.getItem(key)!)
  stored.theme = { ...stored.theme, custom: { ...stored.theme.custom, primary } }
  localStorage.setItem(key, JSON.stringify(stored))
  sync.notify()
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  caught = null
  onColor = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(
    <MemoryRouter><Boundary><ThemePresetsProvider><SettingsProvider>
      <ThemeSettingsSync /><App />
    </SettingsProvider></ThemePresetsProvider></Boundary></MemoryRouter>,
  ))
  await act(async () => theme.setTheme('custom'))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.restoreAllMocks()
})

describe('ThemeSettingsSync', () => {
  it('settles on the last colour when a second change lands while the first is saving', async () => {
    onColor = (color) => { if (color === '#111111') { onColor = null; pick('#222222') } }
    await act(async () => pick('#111111'))
    expect(caught).toBeNull()
    expect(theme.customColors.primary).toBe('#222222')
    expect(saved?.custom?.primary).toBe('#222222')
  })

  it('saves a normal colour change', async () => {
    await act(async () => pick('#333333'))
    expect(saved).toMatchObject({ preset: 'custom', custom: { primary: '#333333' } })
  })

  it('still applies a theme from another device', async () => {
    await act(async () => arriveFromOtherDevice('#444444'))
    expect(theme.customColors.primary).toBe('#444444')
  })

  it('agrees on one colour when another device changes it mid-edit', async () => {
    await act(async () => { pick('#555555'); arriveFromOtherDevice('#666666') })
    expect(caught).toBeNull()
    expect(saved?.custom?.primary).toBe(theme.customColors.primary)
  })
})
