import { normalizeLegacyAppPath } from '@tinycld/core/lib/org-routes'

// Maps incoming deep-link / universal-link paths to in-app routes before
// expo-router resolves them. The public web contract is `demo.tinycld.org/demo`
// (what the AASA/assetlinks claim and the marketing button links to), but the
// app's demo handler lives in the pre-auth public tree at `/p/demo`, so we
// rewrite it here. Anything else passes through as a normalized pathname.
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
    // `path` may arrive as a bare path (`/demo`) OR as a full URL with ANY scheme:
    // `https://demo.tinycld.org/demo` (universal link) or `tinycld:///` (the app's own
    // custom scheme — what iOS hands a normal home-screen cold launch). The old
    // code only normalized `http`-prefixed strings, so `tinycld:///` fell through
    // verbatim and expo-router tried to match the literal route `tinycld:///` →
    // "Unmatched Route" on every device launch. Normalize any `scheme://…` URL to
    // its pathname so the root launch resolves to `/` (→ app/index.tsx).
    const isSchemeUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(path)
    let pathname = path
    let search = ''
    if (isSchemeUrl) {
        try {
            const url = new URL(path)
            pathname = url.pathname || '/'
            search = url.search
        } catch {
            // Malformed URL — fall through with the original string.
            return path
        }
    }
    if (pathname === '/demo' || pathname.startsWith('/demo/')) {
        return demoPath(pathname)
    }
    // The browser-sheet passkey flow returns on tinycld://auth/callback. The
    // sheet's promise carries the result; on Android the link also reaches
    // the router, and this route just steps back (see core/lib/native-auth.ts).
    if (
        isSchemeUrl &&
        pathname === '/callback' &&
        path.toLowerCase().startsWith('tinycld://auth/')
    ) {
        return '/a/native-auth/callback'
    }
    // App routes moved under APP_PREFIX. Universal links minted before the move
    // — notably emailed invite and reset links opened on a phone — still arrive
    // unprefixed, so rewrite them rather than dropping the user on +not-found.
    // The web-side counterpart is legacyAppRedirect in
    // core/server/coreserver/static.go.
    return `${normalizeLegacyAppPath(pathname)}${search}`
}

// `/demo/<slug>` is a demo link that opens one package (a link handed out to
// show boards or books). Only the first segment counts, and only when it looks
// like a package slug; the landing checks it against the installed packages.
function demoPath(pathname: string): string {
    const slug = pathname.split('/')[2] ?? ''
    return DEMO_SLUG.test(slug) ? `/p/demo?to=${slug}` : '/p/demo'
}

const DEMO_SLUG = /^[a-z0-9-]+$/
