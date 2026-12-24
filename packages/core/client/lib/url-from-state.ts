// The URL of a navigation state. It imports nothing, so a unit test can run it.

export type UrlParams = Record<string, string | string[]>

export interface Url<P extends object = UrlParams> {
    /** The path, without query or hash: `/a/notes/NB/NB-1`. */
    pathname: string
    /** The path's dynamic segments and the query params, decoded. */
    params: P
    /** Path, query and hash: `/a/notes?tag=draft`. */
    href: string
}

export interface NavRoute {
    name: string
    params?: object
    path?: string
    state?: NavState
}

export interface NavState {
    index?: number
    routes: NavRoute[]
}

const NOT_FOUND = '+not-found'
const SITEMAP = '_sitemap'

// The keys that a navigator keeps in params and that are not URL params: a nested navigation, and internal flags.
const isNavigationKey = (key: string) =>
    key === 'screen' || key === 'params' || key.startsWith('__internal')

function decode(value: string): string {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}

function urlParams(raw: object | undefined): UrlParams {
    const params: UrlParams = {}
    for (const [key, value] of Object.entries(raw ?? {})) {
        if (isNavigationKey(key)) continue
        if (typeof value === 'string') params[key] = decode(value)
        else if (Array.isArray(value)) params[key] = value.map(v => decode(String(v)))
        else if (typeof value === 'number' || typeof value === 'boolean')
            params[key] = String(value)
    }
    return params
}

function routeSegments(name: string): string[] {
    return name.split('/').filter(Boolean)
}

/** The path segment a route name stands for: [] for a group or a missing optional param. */
function pathPart(segment: string, params: UrlParams, pathParams: Set<string>): string[] {
    if (segment.startsWith('(') && segment.endsWith(')')) return []
    if (segment === NOT_FOUND) {
        pathParams.add('not-found')
        const value = params['not-found']
        if (value === undefined) return []
        return Array.isArray(value) ? value : [value]
    }
    if (segment.startsWith('[...') && segment.endsWith(']')) {
        const name = segment.slice(4, -1).replace(/\?$/, '')
        pathParams.add(name)
        const value = params[name]
        if (value === undefined) return []
        return Array.isArray(value) ? value : [value]
    }
    if (segment.startsWith('[') && segment.endsWith(']')) {
        const name = segment.slice(1, -1)
        pathParams.add(name)
        const value = params[name]
        if (value === undefined || value === '') return []
        return [Array.isArray(value) ? value.join(',') : value]
    }
    return [segment]
}

function hrefOf(pathname: string, params: UrlParams, pathParams: Set<string>): string {
    const query = new URLSearchParams()
    let hash: string | undefined
    for (const [key, value] of Object.entries(params)) {
        if (pathParams.has(key)) continue
        if (key === '#') {
            hash = Array.isArray(value) ? value[0] : value
            continue
        }
        for (const v of Array.isArray(value) ? value : [value]) query.append(key, v)
    }
    const search = query.toString()
    return `${pathname}${search ? `?${search}` : ''}${hash ? `#${hash}` : ''}`
}

/** A state that no navigator has read yet has no index; its last route is the focused one. */
const focusedRoute = (state: NavState) => state.routes[state.index ?? state.routes.length - 1]

const EMPTY_URL: Url = { pathname: '/', params: {}, href: '/' }

/**
 * The URL that a root navigation state stands for. Components use `useUrl`. The exceptions are the root layout
 * (`app/_layout.tsx`) and `PageGate` of the frame: each chooses a gate for the page that `Slot` draws, and `useUrl`
 * changes after that page.
 */
export function urlFromState(state: NavState | undefined): Url {
    if (!state || state.routes.length === 0) return EMPTY_URL
    const root = focusedRoute(state)
    if (root.name === NOT_FOUND || root.name === SITEMAP) {
        const path = root.path || (root.name === NOT_FOUND ? '/' : `/${root.name}`)
        return { pathname: path, params: {}, href: path }
    }

    // The root layout of the app is a route with an empty name
    const segments: string[] = []
    let leafParams: object | undefined
    let current: NavState | undefined = state
    while (current) {
        const route: NavRoute = focusedRoute(current)
        segments.push(...routeSegments(route.name))
        leafParams = route.params
        current = route.state
    }

    // A navigator that has not rendered yet holds the rest of the path as a
    // nested { screen, params } payload; its innermost params are the URL's.
    let payload = leafParams as { screen?: unknown; params?: unknown } | undefined
    while (payload && typeof payload.screen === 'string') {
        segments.push(...routeSegments(payload.screen))
        if (!payload.params || typeof payload.params !== 'object') break
        payload = payload.params as { screen?: unknown; params?: unknown }
    }
    const params = urlParams(payload ?? leafParams)

    if (segments[segments.length - 1] === 'index') segments.pop()
    const pathParams = new Set<string>()
    const pathname = `/${segments.flatMap(segment => pathPart(segment, params, pathParams)).join('/')}`
    return { pathname, params, href: hrefOf(pathname, params, pathParams) }
}
