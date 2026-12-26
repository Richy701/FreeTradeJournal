import { describe, expect, it } from 'vitest'
import { isVerificationThrottled } from '../src/verification-throttle'

describe('verification link throttling', () => {
  it('recognises the refusal Google wraps in an internal error', () => {
    // Shape copied from the production log, Dec 2026
    const err = Object.assign(
      new Error('An internal error has occurred. Raw server response: "{"error":{"code":400,"message":"TOO_MANY_ATTEMPTS_TRY_LATER"}}"'),
      { code: 'auth/internal-error' },
    )
    expect(isVerificationThrottled(err)).toBe(true)
  })
  it('recognises the dedicated error code', () => {
    expect(isVerificationThrottled({ code: 'auth/too-many-requests' })).toBe(true)
  })
  it('leaves every other failure alone', () => {
    expect(isVerificationThrottled(new Error('network down'))).toBe(false)
    expect(isVerificationThrottled(undefined)).toBe(false)
  })
})
