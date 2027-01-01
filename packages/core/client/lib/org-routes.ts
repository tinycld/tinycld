import { packages } from 'ferrobase:packages'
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

export const CONNECT_HREF = appHref('connect')

const PUBLIC_PAGES: readonly string[] = [
    'accept-invite',
    'reset-password',
    'setup',
    'connect',
    'verify-email',
    'confirm-email',
].map(page => `${APP_PREFIX}/${page}`)

/** True for a page that opens with no user. Such a page has no frame, no sign-in and no records of a user. */
export const isPublicPath = (pathname: string): boolean =>
    pathname.startsWith('/p/') || PUBLIC_PAGES.includes(pathname)

/**
 * The path of a route of a navigator, by its name: a group and a last `index` are no part of it. A dynamic part stays
 * as its name (`[id]`).
 */
export function pathOfRoute(name: string): string {
    const parts = name.split('/').filter(part => part !== '' && !part.startsWith('('))
    if (parts.at(-1) === 'index') parts.pop()
    return `/${parts.join('/')}`
}

/** `one` gives a layout this name, with its file, when a page below it has the name of the layout. */
const RENAMED_LAYOUT = /^__one_layout:\.\/(.*)\/_layout\.[jt]sx?$/

/** The name of the package of a route of the navigator of `a/(app)`, or null for a page of the app. */
export function packageOfAppRoute(name: string): string | null {
    const folder = RENAMED_LAYOUT.exec(name)?.[1]
    return activePackageFromPathname(pathOfRoute(folder ?? `a/(app)/${name}`))
}

/** True for a step of the setup. It needs a user, but it has no rail. The page of the setup token is `/a/setup` itself. */
export const isSetupStepPath = (pathname: string): boolean =>
    pathname.startsWith(`${APP_PREFIX}/setup/`)

/**
 * The start page of an installed package. The build decides where a package is, so no code writes that address as a
 * text. For a peer that can be absent, look in `usePackages()` first.
 */
export function packageHref(name: string): string {
    const mount = packages.find(entry => entry.name === name)?.mount
    if (!mount) throw new Error(`the package "${name}" is not installed or has no page`)
    return mount
}

/** Where the public pages of an installed package are: they open with no session. Make a share link with this. */
export function packagePublicHref(name: string): string {
    const mount = packages.find(entry => entry.name === name)?.publicMount
    if (!mount) throw new Error(`the package "${name}" is not installed or has no public page`)
    return mount
}

/** The name of the package whose page is at `pathname`, or null outside a package. */
export function activePackageFromPathname(pathname: string): string | null {
    const [path = ''] = pathname.split(/[?#]/, 1)
    let found: { name: string; mount: string } | null = null
    for (const { name, mount } of packages) {
        if (mount === null || (path !== mount && !path.startsWith(`${mount}/`))) continue
        if (found === null || mount.length > found.mount.length) found = { name, mount }
    }
    return found?.name ?? null
}

/**
 * Where a package switcher (the rail, the tab bar, the More drawer) goes: the inner page that the user left, or the
 * start of the package on a first visit. The saved page comes from storage, so one that is not of this package now is
 * not used.
 */
export function packageReturnHref(name: string, lastHref: string | undefined): Href {
    const isOwn = lastHref !== undefined && activePackageFromPathname(lastHref) === name
    return (isOwn ? lastHref : packageHref(name)) as Href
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
 * Makes the paths of the app itself. A page of a package has `packageHref`.
 *
 *     openPage(orgHref('settings'))
 *     openPage(orgHref('people/[id]', { id: '123' }))
 */
export const useOrgHref = () => orgHref
