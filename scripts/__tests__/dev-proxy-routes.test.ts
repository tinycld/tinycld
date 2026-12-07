import { describe, expect, it } from 'vitest'
import { createPbRouter, parseDavPrefixes } from '../dev-proxy-routes'

describe('createPbRouter', () => {
    it('sends the fixed PocketBase surfaces and /dav to PocketBase', () => {
        const router = createPbRouter()
        for (const url of [
            '/api/health',
            '/_/',
            '/dav/widgets/a.txt',
            '/.well-known/caldav',
            '/oauth/token',
        ]) {
            expect(router.isPbPath(url), url).toBe(true)
        }
        expect(router.isPbPath('/a/widgets')).toBe(false)
    })

    // The server owns the DAV mounts; the proxy learns them, aliases included,
    // from the server, and names no package itself.
    it('sends a DAV alias to PocketBase only once the server reported it', () => {
        const router = createPbRouter()
        expect(router.isPbPath('/widgets/notes.txt')).toBe(false)
        router.setDavPrefixes(['/dav/widgets', '/widgets'])
        expect(router.isPbPath('/widgets')).toBe(true)
        expect(router.isPbPath('/widgets/notes.txt?x=1')).toBe(true)
        expect(router.isPbPath('/widgetsmith')).toBe(false)
    })

    it('never sends a Metro bundle or source map to PocketBase', () => {
        const router = createPbRouter()
        router.setDavPrefixes(['/widgets'])
        expect(router.isPbPath('/widgets/tinycld/widgets/sidebar.bundle?platform=web')).toBe(false)
        expect(router.isPbPath('/widgets/x.map')).toBe(false)
    })
})

describe('parseDavPrefixes', () => {
    it('reads the server answer and drops anything that is not a path', () => {
        expect(parseDavPrefixes({ prefixes: ['/dav/widgets', '/widgets', 7, 'nope', ''] })).toEqual(
            ['/dav/widgets', '/widgets']
        )
        expect(parseDavPrefixes(null)).toEqual([])
        expect(parseDavPrefixes({ prefixes: 'x' })).toEqual([])
    })
})
