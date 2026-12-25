import type { Auth } from '@ferrobase/client/auth'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { tellAtSignIn } from '@tinycld/core/client/internal/lib/tell-at-sign-in'
import { expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({ auth: { state: 'signedOut' }, announce: vi.fn() }))

vi.mock('@tinycld/core/client/lib/session', () => ({
    currentSession: () => ({ auth: fake.auth }),
}))
// Node cannot load the native modules
vi.mock('react-native', () => ({
    AccessibilityInfo: { announceForAccessibilityWithOptions: fake.announce },
    Platform: { OS: 'ios' },
}))

// A native screen reader does not say a text that comes into a form that shows already
it('gives each text to the screen reader, also a later one', () => {
    const auth = fake.auth as Auth
    tellAtSignIn(auth, 'first')
    tellAtSignIn(auth, 'second')
    expect(useSignInNoticeStore.getState().notice).toBe('second')
    expect(fake.announce.mock.calls).toEqual([
        ['first', { queue: true }],
        ['second', { queue: true }],
    ])
})
