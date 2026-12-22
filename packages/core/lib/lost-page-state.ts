interface PageRoute {
    key: string
    params?: object | undefined
    state?: unknown
}

interface PageState {
    index: number
    routes: readonly PageRoute[]
}

/**
 * For the retry after an error of the frame. The frame unmounts with an error, and its navigators then clear their part
 * of the root state: a page would lose its params, and another page would open. This gives `atError` when that is what
 * happened, and null when another page opened since.
 */
export function lostPageState<S extends PageState>(atError: S, now: PageState): S | null {
    const before = atError.routes[atError.index]
    const current = now.routes[now.index]
    if (before?.state === undefined || current === undefined) return null
    const isSamePage = current.key === before.key && current.params === before.params
    return isSamePage && current.state === undefined ? atError : null
}
