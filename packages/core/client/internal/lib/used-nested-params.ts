// A move into another part of the app keeps, on each outer route, which page to open inside it (`screen` with its
// `params`). The navigator reads this when it mounts. It stays on the route, and the history of the browser holds it: a
// Back that mounts that part again then opens the first page of the move in place of the page of the entry.

const NESTED = ['screen', 'params', 'initial'] as const

interface NavState {
    routes: readonly { params?: object; state?: NavState }[]
}

/**
 * Drops the page to open from each route that has its state, so the page is open. It changes the objects themselves,
 * because the history holds the same ones.
 */
export function dropUsedNestedParams(state: NavState | undefined): void {
    for (const route of state?.routes ?? []) {
        if (!route.state) continue
        const params = route.params as Record<string, unknown> | undefined
        if (params && 'screen' in params) for (const key of NESTED) delete params[key]
        dropUsedNestedParams(route.state)
    }
}
