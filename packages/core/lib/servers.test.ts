import { getResolvedAddress } from '@tinycld/core/lib/server-address'
import { serverHostname } from '@tinycld/core/lib/server-host'
import { normalizeAddress } from '@tinycld/core/lib/server-origin'
import {
    addServer,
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
])('the text "%s" is no server address', input => {
    expect(normalizeAddress(input)).toBeNull()
    expect(() => addServer(input)).toThrow('That is not a server address.')
    expect(origins()).toEqual([])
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
