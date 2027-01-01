import type { NavigationAction, NavigationState, Router } from '@react-navigation/routers'

const SIGNED_IN_PAGES = 'a/(app)'

/**
 * The router of the root stack of a phone, for the screen that holds the signed-in pages. One frame holds them all, so
 * there is one such screen. A link to a signed-in page from a public page navigates to it, and a stack then adds a second
 * screen, with a second frame and its queries. With `pop`, the stack goes back to the screen that it has.
 */
export function signedInPagesRouter<State extends NavigationState, Action extends NavigationAction>(
    original: Router<State, Action>
): Partial<Router<State, Action>> {
    return {
        getStateForAction: (state, action, options) =>
            original.getStateForAction(state, withPop(action), options),
    }
}

function withPop<Action extends NavigationAction>(action: Action): Action {
    const { payload } = action
    const isToSignedInPages =
        action.type === 'NAVIGATE' &&
        payload !== undefined &&
        'name' in payload &&
        payload.name === SIGNED_IN_PAGES
    return isToSignedInPages ? { ...action, payload: { ...payload, pop: true } } : action
}
