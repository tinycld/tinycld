// Which requests the dev proxy sends to PocketBase rather than Expo.
//
// Each prefix matches the path exactly or as a path prefix (followed by '/'),
// so '/api' catches '/api' and '/api/foo' but not '/apiv2'.
//   /api                  REST + SSE realtime + custom routes
//   /_                    admin UI
//   /dav                  every DAV mount (CalDAV, CardDAV, WebDAV), at
//                         /dav/<slug>
//   /.well-known/caldav   service discovery (302s)
//   /.well-known/carddav
//   /.well-known/webdav
//   /oauth                token/device/revoke/userinfo endpoints (the CLI
//                         logs in against the proxy origin; the consent
//                         SCREEN is the SPA route /p/oauth/authorize)
//   /.well-known/oauth-authorization-server   RFC 8414 metadata
//
// A DAV source may also answer at an older path outside /dav (an alias, so a
// client set up before the mount moved keeps working). Those paths belong to
// the packages, so the proxy does not list them: it asks the server, which
// knows every prefix the DAV servers claimed (GET DAV_PREFIXES_PATH).
const PB_PREFIXES = [
    '/api',
    '/_',
    '/dav',
    '/.well-known/caldav',
    '/.well-known/carddav',
    '/.well-known/webdav',
    '/oauth',
    '/.well-known/oauth-authorization-server',
]

/** The server route that lists every claimed DAV prefix (coreserver). */
export const DAV_PREFIXES_PATH = '/api/dav-prefixes'

// Metro serves lazily-imported package chunks (React.lazy / dynamic import)
// from a URL derived from the module's path, which starts with the package
// slug, the same first segment as a DAV alias at that slug. Metro bundle and
// source-map requests are always Expo's; a real DAV request never targets a
// `.bundle`/`.map` path.
function isMetroAssetPath(pathname: string): boolean {
    return pathname.endsWith('.bundle') || pathname.endsWith('.map')
}

function underAny(pathname: string, prefixes: readonly string[]): boolean {
    return prefixes.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

export function createPbRouter() {
    let davPrefixes: readonly string[] = []
    return {
        isPbPath(url: string): boolean {
            const pathname = url.split('?', 1)[0]
            if (isMetroAssetPath(pathname)) return false
            return underAny(pathname, PB_PREFIXES) || underAny(pathname, davPrefixes)
        },
        setDavPrefixes(prefixes: readonly string[]) {
            davPrefixes = prefixes
        },
    }
}

/** The prefixes in the server's answer to DAV_PREFIXES_PATH; [] for anything else. */
export function parseDavPrefixes(body: unknown): string[] {
    if (!body || typeof body !== 'object') return []
    const prefixes = (body as { prefixes?: unknown }).prefixes
    if (!Array.isArray(prefixes)) return []
    return prefixes.filter((p): p is string => typeof p === 'string' && p.startsWith('/'))
}
