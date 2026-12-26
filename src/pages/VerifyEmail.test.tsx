// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  send: vi.fn(),
  toastError: vi.fn(),
  user: { email: 'trader@example.com', emailVerified: false, metadata: { creationTime: '' } },
}))
vi.mock('firebase/functions', () => ({ getFunctions: () => ({}), httpsCallable: () => h.send }))
vi.mock('sonner', () => ({ toast: { error: h.toastError } }))
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }))
vi.mock('@/contexts/auth-context', () => ({
  useAuth: () => ({ user: h.user, logout: vi.fn(), refreshUser: vi.fn() }),
}))
vi.mock('@/components/auth/auth-layout', () => ({
  AuthLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

import VerifyEmail from './VerifyEmail'

let root: Root
let box: HTMLDivElement
const resend = () => box.querySelector('button')!
const mount = async (accountAgeMs: number) => {
  h.user.metadata.creationTime = new Date(Date.now() - accountAgeMs).toUTCString()
  await act(async () => root.render(<VerifyEmail />))
}
const click = async () => {
  await act(async () => { resend().click() })
  await act(async () => { await new Promise(r => setTimeout(r, 20)) })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  h.send.mockReset()
  h.toastError.mockReset()
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(async () => {
  await act(async () => root.unmount())
  box.remove()
})

describe('resending the verification email', () => {
  it('starts on a countdown right after signup, when an email has just gone out', async () => {
    await mount(5_000)
    expect(resend().disabled).toBe(true)
    expect(resend().textContent).toMatch(/Resend in \d+s/)
  })
  it('is available straight away for someone returning later', async () => {
    await mount(10 * 60_000)
    expect(resend().disabled).toBe(false)
  })
  it('explains a throttled resend and starts the countdown', async () => {
    h.send.mockRejectedValue(Object.assign(new Error('Try again in a minute.'), { code: 'functions/resource-exhausted' }))
    await mount(10 * 60_000)
    await click()
    expect(h.toastError).toHaveBeenCalledWith('Try again in a minute.')
    expect(resend().textContent).toMatch(/Resend in \d+s/)
  })
  it('never shows a raw server error', async () => {
    h.send.mockRejectedValue(Object.assign(new Error('INTERNAL'), { code: 'functions/internal' }))
    await mount(10 * 60_000)
    await click()
    expect(h.toastError).toHaveBeenCalledWith('Could not send the verification email. Please try again.')
    expect(resend().disabled).toBe(false)
  })
})
