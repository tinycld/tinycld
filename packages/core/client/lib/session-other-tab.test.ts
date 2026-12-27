// What the store of the browser says about the sign-in of another tab.
import { isOtherTabUser } from '@tinycld/core/client/lib/session'
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'

// Null at the import, so that the session opens no server. A test is then a web page.
const page = vi.hoisted(() => ({ origin: null as string | null }))
vi.mock('@tinycld/core/client/internal/lib/page-origin', () => ({
    pageOrigin: () => page.origin,
}))

const USER_KEY = 'ferrobase.user.0123456789abcdef'
const MARK_KEY = 'ferrobase.signedOut.0123456789abcdef'

beforeEach(() => {
    page.origin = 'http://app.example.com'
    localStorage.clear()
})

test('another user in the store is that of another tab', () => {
    localStorage.setItem(USER_KEY, 'user-2')
    expect(isOtherTabUser('user-1')).toBe(true)
})

test('the same user, and no user, are not', () => {
    expect(isOtherTabUser('user-1')).toBe(false)
    localStorage.setItem(USER_KEY, 'user-1')
    expect(isOtherTabUser('user-1')).toBe(false)
})

test('a user whom the mark of a sign-out covers is not', () => {
    localStorage.setItem(USER_KEY, 'user-2')
    localStorage.setItem(MARK_KEY, 'user-2')
    expect(isOtherTabUser('user-1')).toBe(false)
})

test('a store that throws says no, with a line in the log', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('the store is blocked')
    })
    onTestFinished(() => {
        logged.mockRestore()
        read.mockRestore()
    })
    localStorage.setItem(USER_KEY, 'user-2')
    expect(isOtherTabUser('user-1')).toBe(false)
    expect(logged).toHaveBeenCalledWith('[core.session.other-tab]', expect.any(Error))
})

test('a phone has no other tab', () => {
    page.origin = null
    localStorage.setItem(USER_KEY, 'user-2')
    expect(isOtherTabUser('user-1')).toBe(false)
})
