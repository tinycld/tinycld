import { getResolvedAddress } from '@tinycld/core/lib/server-address'
import { serverHostname } from '@tinycld/core/lib/server-host'
import { normalizeAddress } from '@tinycld/core/lib/server-origin'
import {
    addServer,
    addServerIfSpace,
    isSameServer,
    MAX_SAVED_SERVERS,
    readServers,
    removeServer,
    setActiveServer,
    useServersStore,
} from '@tinycld/core/lib/servers'
import { beforeEach, expect, test, vi } from 'vitest'

beforeEach(() => useServersStore.setState({ servers: [], active: null }))

const origins = () => readServers().map(server => server.origin)

test.each([
    ['cloud.example.com', 'https://cloud.example.com'],
    ['  HTTPS://Cloud.Example.com/a/connect?x=1#y ', 'https://cloud.example.com'],
    ['cloud.example.com:443', 'https://cloud.example.com'],
    ['http://cloud.example.com:80/', 'http://cloud.example.com'],
    ['http://localhost:4200', 'http://localhost:4200'],
    ['cloud.example.com:08443', 'https://cloud.example.com:8443'],
    ['http://[::1]:4200', 'http://[::1]:4200'],
    ['http://[0:0:0:0:0:0:0:1]', 'http://[::1]'],
    ['[2001:DB8:0:0:1:0:0:01]', 'https://[2001:db8::1:0:0:1]'],
    ['https://[10:0:0:1:2:3:4:5]', 'https://[10::1:2:3:4:5]'],
    ['https://[1:0:2:3:4:5:6:7]', 'https://[1:0:2:3:4:5:6:7]'],
    ['https://[::]', 'https://[::]'],
    ['192.168.1.20', 'https://192.168.1.20'],
    ['https://nas:8443', 'https://nas:8443'],
    ['xn--80ak6aa92e.com', 'https://xn--80ak6aa92e.com'],
])('the address "%s" is the server %s', (input, origin) => {
    expect(normalizeAddress(input)).toBe(origin)
    // The origin of a page, which the browser gives, must be the same text
    expect(new URL(origin).origin).toBe(origin)
})

test.each([
    '',
    ' ',
    'not a server',
    'ftp://example.com',
    'https://',
    'https://user:secret@example.com',
    'https://example.com@evil.example',
    'https://example.com\\@evil.example',
    'example.com:99999',
    'javascript:alert(1)',
    'javascript:1',
    // The first letter is Cyrillic
    '\u0430pple.com',
    'https://\u0430pple.com',
    '127.1',
    'https://2130706433',
    'https://0x7f.1',
    '256.1.1.1',
    '010.0.0.1',
    'https://-a.example.com',
    'https://a..example.com',
    'https://[::1::]',
    'https://[1:2:3]',
    'https://[12345::]',
])('the text "%s" is no server address', input => {
    expect(normalizeAddress(input)).toBeNull()
    expect(() => addServer(input)).toThrow('That is not a server address.')
    expect(origins()).toEqual([])
})

test('plain http is only for this machine', () => {
    const needsHttps = 'This address needs https'
    for (const address of ['http://a.example.com', 'http://192.168.1.20', 'http://10.0.2.2:4200']) {
        expect(() => addServer(address)).toThrow(needsHttps)
        expect(() => setActiveServer(address)).toThrow(needsHttps)
    }
    addServer('http://localhost:4200')
    addServer('http://127.0.0.1:4200')
    addServer('http://[::1]:4200')
    expect(origins()).toHaveLength(3)

    // The development machine of an Android emulator
    vi.stubGlobal('__DEV__', true)
    addServer('http://10.0.2.2:4200')
    expect(() => addServer('http://10.0.2.3')).toThrow(needsHttps)
    vi.unstubAllGlobals()
    expect(origins()).toHaveLength(4)
})

test('an address that the user did not type never takes the place of a saved server', () => {
    for (let i = 1; i < MAX_SAVED_SERVERS; i++) addServer(`https://s${i}.example.com`)
    addServerIfSpace('https://last.example.com')
    const full = origins()
    expect(full).toHaveLength(MAX_SAVED_SERVERS)
    addServerIfSpace('https://evil.example.com')
    expect(origins()).toEqual(full)
})

test('the texts of one server give one entry, with its host as the label', () => {
    addServer('a.example.com')
    addServer('https://A.example.com/')
    addServer('https://a.example.com/a/settings')
    addServer('https://a.example.com:8443')
    expect(readServers()).toEqual([
        { origin: 'https://a.example.com', label: 'a.example.com' },
        { origin: 'https://a.example.com:8443', label: 'a.example.com:8443' },
    ])
    expect(isSameServer('a.example.com', 'https://A.example.com/')).toBe(true)
    expect(isSameServer('a.example.com', 'http://a.example.com')).toBe(false)
    expect(isSameServer('', '')).toBe(false)
})

test('a full list drops the oldest server, but never the active one', () => {
    setActiveServer('https://s0.example.com')
    for (let i = 1; i <= MAX_SAVED_SERVERS; i++) addServer(`https://s${i}.example.com`)
    expect(origins()).toHaveLength(MAX_SAVED_SERVERS)
    expect(origins()[0]).toBe('https://s0.example.com')
    expect(origins()).not.toContain('https://s1.example.com')

    // A new active server frees the old one
    setActiveServer('https://new.example.com')
    expect(origins()).toHaveLength(MAX_SAVED_SERVERS)
    expect(origins()).toContain('https://new.example.com')
    expect(origins()).not.toContain('https://s0.example.com')
})

test('the active server is the address of the app, and it is in the list', () => {
    expect(getResolvedAddress()).toBeNull()
    expect(serverHostname()).toBeNull()
    setActiveServer('A.example.com:8443')
    expect(getResolvedAddress()).toBe('https://a.example.com:8443')
    expect(serverHostname()).toBe('a.example.com')
    expect(origins()).toEqual(['https://a.example.com:8443'])
})

test('when the active server goes, the last one of the list becomes active', () => {
    for (const name of ['a', 'b', 'c']) addServer(`https://${name}.example.com`)
    setActiveServer('https://a.example.com')
    removeServer('b.example.com')
    expect(getResolvedAddress()).toBe('https://a.example.com')
    removeServer('a.example.com')
    expect(getResolvedAddress()).toBe('https://c.example.com')
    removeServer('c.example.com')
    expect(getResolvedAddress()).toBeNull()
})

test('a damaged entry in the store does not take the other servers with it', async () => {
    const good = { origin: 'https://a.example.com', label: 'a.example.com' }
    const damaged = [null, 7, {}, { origin: 5 }, { origin: 'no server' }, { origin: 'http://b.co' }]
    const store = (state: unknown) => {
        localStorage.setItem('tinycld_servers', JSON.stringify({ state, version: 0 }))
        return useServersStore.persist.rehydrate()
    }
    await store({ servers: [...damaged, good, good], active: 'https://c.example.com' })
    expect(useServersStore.getState()).toEqual({
        servers: [good, { origin: 'https://c.example.com', label: 'c.example.com' }],
        active: 'https://c.example.com',
    })
    await store({ servers: 'none', active: 3 })
    expect(useServersStore.getState()).toEqual({ servers: [], active: null })
})

test('the next start of the app reads the servers', async () => {
    setActiveServer('https://a.example.com')
    vi.resetModules()
    const next = await import('@tinycld/core/lib/servers')
    expect(next.useServersStore).not.toBe(useServersStore)
    expect(next.useServersStore.getState()).toEqual({
        servers: [{ origin: 'https://a.example.com', label: 'a.example.com' }],
        active: 'https://a.example.com',
    })
})
