interface State {
    type?: string
    index?: number
    routes: { state?: State }[]
}

/**
 * Whether the page on the screen has another page of a stack behind it, from the root navigation state. The swipe from
 * the left edge of a phone then goes back. `router.canGoBack()` is another question: it also counts a page that is not in
 * a stack, and no swipe goes there.
 */
export function hasPageBehind(state: State | undefined): boolean {
    if (state === undefined) return false
    const index = state.index ?? state.routes.length - 1
    if (state.type === 'stack' && index > 0) return true
    return hasPageBehind(state.routes[index]?.state)
}
