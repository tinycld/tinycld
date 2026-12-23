import { beforeEach, expect, test, vi } from 'vitest'

const FLAG = 'tinycld_key_store_is_mine'
const KEY = 'ferrobase.refresh.0123456789abcdef'

// Node cannot load the native modules. `keychain` is what the device keeps, also after the app is deleted.
const device = vi.hoisted(() => ({
    os: 'ios',
    keychain: new Map<string, string>(),
    resets: [] as string[],
    isLocked: false,
}))

vi.mock('one', () => ({ One: { Storage: localStorage } }))
vi.mock('react-native', () => ({
    Platform: {
        get OS() {
            return device.os
        },
    },
}))
vi.mock('react-native-keychain', () => ({
    getAllGenericPasswordServices: async () => [...device.keychain.keys()],
    resetGenericPassword: async ({ service }: { service: string }) => {
        if (device.isLocked) throw new Error('locked')
        device.resets.push(service)
        device.keychain.delete(service)
    },
}))
vi.mock('@ferrobase/client/auth/native', () => ({
    // The real one throws for each other value, and for no value
    secureStorage: ({ platform }: { platform: string }) => {
        if (platform !== device.os) throw new Error(`secureStorage got the platform ${platform}`)
        return {
            get: async (key: string) => device.keychain.get(key) ?? null,
            set: async (key: string, value: string | null) => {
                if (value === null) device.keychain.delete(key)
                else device.keychain.set(key, value)
            },
        }
    },
}))

/** The next start of the app: a new process, so each module starts again. */
async function startApp() {
    vi.resetModules()
    return (await import('@tinycld/core/client/internal/lib/token-storage.native')).tokenStorage
}

beforeEach(() => {
    localStorage.clear()
    device.os = 'ios'
    device.isLocked = false
    device.resets = []
    device.keychain = new Map([
        [KEY, 'old-token'],
        ['ferrobase.refresh.other', 'old-token-2'],
        ['of-another-library', 'kept'],
    ])
})

test('the first start after an install finds no token of an earlier install', async () => {
    const storage = await startApp()
    expect(await storage.get(KEY)).toBeNull()
    expect([...device.keychain.keys()]).toEqual(['of-another-library'])
})

test('a write at the first start waits for the clear, which happens one time only', async () => {
    const storage = await startApp()
    await Promise.all([storage.get(KEY), storage.set(KEY, 'new-token')])
    expect(await storage.get(KEY)).toBe('new-token')
    expect(device.resets).toHaveLength(2)

    const next = await startApp()
    expect(await next.get(KEY)).toBe('new-token')
    expect(device.resets).toHaveLength(2)
})

test('a flag that the app cannot read clears nothing', async () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('no storage')
    })
    try {
        const storage = await startApp()
        expect(await storage.get(KEY)).toBe('old-token')
        expect(device.resets).toEqual([])
    } finally {
        read.mockRestore()
    }
    expect(localStorage.getItem(FLAG)).toBeNull()
})

test('a key store that is locked at the first start gives no token, and the next read clears it', async () => {
    device.isLocked = true
    const storage = await startApp()
    await expect(storage.get(KEY)).rejects.toThrow('locked')
    expect(localStorage.getItem(FLAG)).toBeNull()

    device.isLocked = false
    expect(await storage.get(KEY)).toBeNull()
})

test('Android deletes its key store with the app, so nothing is cleared there', async () => {
    device.os = 'android'
    const storage = await startApp()
    expect(await storage.get(KEY)).toBe('old-token')
    expect(device.resets).toEqual([])
})
