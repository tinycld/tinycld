import { signInFromShare } from '@tinycld/core/client/internal/lib/sharing/sign-in'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
import { openSession } from '@tinycld/core/client/lib/session'
import { afterEach, expect, test, vi } from 'vitest'

const keys = vi.hoisted(() => new Map<string, string>())

vi.mock('one', () => ({ One: { Storage: localStorage } }))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))
vi.mock('react-native-keychain', () => ({ getAllGenericPasswordServices: async () => [] }))
vi.mock('@ferrobase/client/auth/native', () => ({
    secureStorage: () => ({
        get: async (key: string) => keys.get(key) ?? null,
        set: async (key: string, value: string | null) => {
            if (value === null) keys.delete(key)
            else keys.set(key, value)
        },
    }),
}))

afterEach(() => vi.unstubAllGlobals())

const answer = (refreshToken: string) => ({
    accessToken: 'access',
    refreshToken,
    expiresAt: Date.now() + 600_000,
    user: { id: 'guest1', role: 'guest', name: 'Guest', email: 'guest@example.com' },
    session: { id: 'session-1' },
})

const url = 'https://native.example.com'

test('keeps the refresh token in the key store, and the next start of the app has the session', async () => {
    const sent: string[] = []
    vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
        if (address.endsWith('/api/auth/refresh')) {
            sent.push(JSON.parse(String(init.body)).refreshToken)
            return Response.json(answer('refresh-2'))
        }
        return Response.json(answer('refresh-1'))
    })
    const first = openSession({ url, storage: tokenStorage })
    await signInFromShare(first, () => fetch(`${url}/api/widgets/share/verify`))
    await first.close()
    expect([...keys.values()]).toContain('refresh-1')

    const restarted = openSession({ url, storage: tokenStorage })
    await restarted.auth.start()
    expect(restarted.auth.user?.id).toBe('guest1')
    expect(sent).toEqual(['refresh-1'])
    await restarted.close()
})
