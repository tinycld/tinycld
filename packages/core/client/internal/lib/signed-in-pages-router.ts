import type { NavigationAction, NavigationState, Router } from '@react-navigation/routers'

const SIGNED_IN_PAGES = 'a/(app)'
const SETUP_STEPS = 'a/setup/'

/**
 * The router of the root stack of a phone, for the moves to the screen that holds the signed-in pages.
 *
 * One frame holds these pages, so there is one such screen. A link to a signed-in page from a public page navigates to
 * it, and a stack then adds a second screen, with a second frame and its queries. With `pop`, the stack goes back to the
 * screen that it has.
 *
 * The steps of the setup are over then: they leave the stack, so that "back" does not return to them.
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

function isToSignedInPages({ payload }: NavigationAction): boolean {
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
