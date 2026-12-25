import { APP_PREFIX } from '@tinycld/core/client/lib/org-routes'

/** The first segment of each page of the app itself, below `/a`. The test compares it with the route files. */
export const APP_PAGES: readonly string[] = ['help', 'reports', 'settings']

// A browser resolves `.` and `..` (also as `%2e`) and reads a backslash as a slash
function leavesItsPlace(path: string) {
    const route = path.split(/[?#]/, 1)[0] ?? ''
    if (route.includes('\\')) return true
    return route.split('/').some(segment => ['.', '..'].includes(segment.replace(/%2e/gi, '.')))
}

/**
 * The address of a row's `open` target (`<package>/<path>`, or a page of the app): the build decides where a package is,
 * so `mountOf` gives it. Null for a package with no page in this app, and for a path that would leave the place it names:
 * the row then opens nothing.
 */
export function recordHrefOf(
    path: string,
    mountOf: (packageName: string) => string | null | undefined
): string | null {
    if (leavesItsPlace(path)) return null
    const bare = path.replace(/^\//, '')
    const name = bare.split(/[/?#]/, 1)[0] ?? ''
    if (APP_PAGES.includes(name)) return `${APP_PREFIX}/${bare}`
    const mount = name === '' ? null : mountOf(name)
    return mount ? `${mount}${bare.slice(name.length)}` : null
}
