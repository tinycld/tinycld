import type { Href } from 'one'

type QueryParams = Record<string, string | number | string[]>

/**
 * The first segment of each route of the app. With it, a route of the app never has the path of a protocol mount
 * (`/dav/<slug>`) or of a public page (`/p`).
 */
export const APP_PREFIX = '/a'

/** The path of a route from the root of the app. Code outside a component uses this in place of `useOrgHref`. */
export function appHref(path: string): Href {
    return (path === '' ? APP_PREFIX : `${APP_PREFIX}/${path}`) as Href
}

/**
 * Where a package switcher (the tab bar, the More drawer) goes for `slug`: the inner page that the user left, or the
 * start of the package on a first visit. The saved path comes from storage, so one that is no route of the app is not
 * used.
 */
export function packageReturnHref(slug: string, lastHref: string | undefined): Href {
    return lastHref?.startsWith(`${APP_PREFIX}/`) ? (lastHref as Href) : appHref(slug)
}

export const CONNECT_HREF = appHref('connect')

/** The slug of the package on the screen, or null outside a package. */
export function activeSlugFromPathname(pathname: string): string | null {
    const prefix = `${APP_PREFIX}/`
    if (!pathname.startsWith(prefix)) return null
    return pathname.slice(prefix.length).split(/[/?]/, 1)[0] || null
}

// At module scope, so that each call of the hook gives the same function: an effect that navigates and lists a new
// function on each render runs again on the render that its own navigation made.
const orgHref = (path: string, params?: QueryParams): Href => {
    const pathname = appHref(path)
    // A string is equal on each render. An object is not, and a `<Redirect>` would then navigate without an end.
    if (!params || Object.keys(params).length === 0) return pathname
    return { pathname, params } as Href
}

/**
 * Makes the paths of the app:
 *
 *     router.push(orgHref('settings'))
 *     router.push(orgHref('people/[id]', { id: '123' }))
 */
export const useOrgHref = () => orgHref
