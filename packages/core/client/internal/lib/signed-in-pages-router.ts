import type { NavigationAction, NavigationState, Router } from '@react-navigation/routers'

export const SIGNED_IN_PAGES = 'a/(app)'
const SETUP_STEPS = 'a/setup/'

type Params = Record<string, unknown>

interface RouteOfState {
    key?: string
    name: string
    params?: object
    path?: string
    state?: object
}

interface StateOfRoutes {
    routes: RouteOfState[]
    preloadedRoutes?: unknown[]
    history?: unknown[]
}

// `[id]` and `[...rest]` in the name of a route. The route of the Not found page has its path under `not-found`.
const DYNAMIC_PART = /\[+(?:\.\.\.)?([^[\]?]+)\??\]+/g

const namesOf = (route: string): string[] =>
    route === '+not-found'
        ? ['not-found']
        : [...route.matchAll(DYNAMIC_PART)].map(([, name]) => name)

const isParams = (value: unknown): value is Params => typeof value === 'object' && value !== null

/** The names of the path params of the pages below a route: in its state, and in params that name a nested screen. */
function namesBelow(nested: object | undefined, params: object | undefined): string[] {
    const routes = (nested as StateOfRoutes | undefined)?.routes ?? []
    const inState = routes.flatMap(route => [
        ...namesOf(route.name),
        ...namesBelow(route.state, route.params),
    ])
    const { screen, params: next } = (params ?? {}) as Params
    if (typeof screen !== 'string') return inState
    return [...inState, ...namesOf(screen), ...namesBelow(undefined, next as object | undefined)]
}

const pick = (params: Params, allowed: ReadonlySet<string>): Params =>
    Object.fromEntries(Object.entries(params).filter(([name]) => allowed.has(name)))

/** For a route with no state yet: its params can name the nested screen to open, with the params of that screen. */
function paramsOfMove(params: Params, allowed: ReadonlySet<string>): Params {
    const picked = pick(params, allowed)
    const { screen, params: next, initial } = params
    const isMove = isParams(next) || initial !== undefined || Object.keys(params).length === 1
    if (typeof screen !== 'string' || !isMove) return picked
    return {
        ...picked,
        screen,
        ...(initial === undefined ? {} : { initial }),
        ...(isParams(next) ? { params: paramsOfMove(next, allowed) } : {}),
    }
}

/**
 * `state` with path params only, on each route. `kept` has the state of a route whose navigator left the screen, by the
 * key of the route. A route also loses its `path`, which is the address with its query.
 */
export function withoutQuery<State extends object>(
    state: State,
    kept: ReadonlyMap<string, object> = new Map(),
    above: string[] = []
): State {
    const { routes, preloadedRoutes, history } = state as unknown as StateOfRoutes
    const clean = ({ path: _path, state: own, params, ...route }: RouteOfState): RouteOfState => {
        const nested = own ?? kept.get(route.key ?? '')
        const here = [...above, ...namesOf(route.name)]
        const allowed = new Set([...here, ...namesBelow(nested, params)])
        return {
            ...route,
            ...(params === undefined
                ? {}
                : {
                      params: nested
                          ? pick(params as Params, allowed)
                          : paramsOfMove(params as Params, allowed),
                  }),
            ...(nested === undefined ? {} : { state: withoutQuery(nested, kept, here) }),
        }
    }
    return {
        ...state,
        routes: routes.map(clean),
        // Screens that no user saw, and the entries of tabs: both can hold params
        ...(preloadedRoutes === undefined ? {} : { preloadedRoutes: [] }),
        ...(history === undefined
            ? {}
            : {
                  history: history.map(entry =>
                      isParams(entry) ? { ...entry, params: undefined } : entry
                  ),
              }),
    }
}

/**
 * The router of the root stack of a phone, for the moves to the screen that holds the signed-in pages.
 *
 * One frame holds these pages, so there is one such screen. A link to a signed-in page from a public page navigates to
 * it, and a stack then adds a second screen, with a second frame and its queries. With `pop`, the stack goes back to the
 * screen that it has.
 *
 * The setup is over then: its steps and the page of its token leave the stack, so that "back" does not return to them.
 */
export function signedInPagesRouter<State extends NavigationState, Action extends NavigationAction>(
    original: Router<State, Action>
): Partial<Router<State, Action>> {
    return {
        getStateForAction: (state, action, options) => {
            if (!isToSignedInPages(action)) {
                return original.getStateForAction(state, action, options)
            }
            const popped = { ...action, payload: { ...action.payload, pop: true } }
            const next = original.getStateForAction(state, popped, options)
            return next && withoutSetupSteps(next)
        },
    }
}

/** A preload names the screen too, but it shows nothing, so the screen that is shown must stay. */
function isToSignedInPages({ type, payload }: NavigationAction): boolean {
    if (type === 'PRELOAD') return false
    return payload !== undefined && 'name' in payload && payload.name === SIGNED_IN_PAGES
}

function withoutSetupSteps<State extends { index?: number; routes: readonly { name: string }[] }>(
    state: State
): State {
    const routes = state.routes.filter(route => !route.name.startsWith(SETUP_STEPS))
    if (routes.length === state.routes.length) return state
    const shown = state.routes[state.index ?? state.routes.length - 1]
    return { ...state, routes, index: routes.indexOf(shown) }
}
