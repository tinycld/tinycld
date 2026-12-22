interface PageRoute {
    key: string
    params?: object | undefined
    state?: unknown
}

export interface PageState {
    index: number
    routes: readonly PageRoute[]
}

/** True when another page opened since the error: another root route, or the same one with other params. */
export function isOtherPage(atError: PageState, now: PageState): boolean {
    const before = atError.routes[atError.index]
    const current = now.routes[now.index]
    return current?.key !== before?.key || current?.params !== before?.params
}

/**
 * For the retry after an error of the frame. The frame unmounts with an error, and its navigators then clear their part
 * of the root state: a page would lose its params, and another page would open. This gives `atError` when that is what
 * happened, and null when another page opened since.
 */
export function lostPageState<S extends PageState>(atError: S, now: PageState): S | null {
    const hadState = atError.routes[atError.index]?.state !== undefined
    const hasState = now.routes[now.index]?.state !== undefined
    return hadState && !hasState && !isOtherPage(atError, now) ? atError : null
}
