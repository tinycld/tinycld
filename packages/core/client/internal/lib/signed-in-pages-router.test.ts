import { CommonActions, StackRouter } from '@react-navigation/routers'
import { signedInPagesRouter } from '@tinycld/core/client/internal/lib/signed-in-pages-router'
import { describe, expect, test } from 'vitest'

const original = StackRouter({})
const router = { ...original, ...signedInPagesRouter(original) }
const options = {
    routeNames: ['a/(app)', 'p/page'],
    routeParamList: {},
    routeGetIdList: {},
}

/** The screens of the stack after the moves that a link makes. */
function namesAfter(...names: string[]) {
    let state = router.getInitialState(options)
    for (const name of names) {
        const next = router.getStateForAction(state, CommonActions.navigate(name), options)
        if (next === null) throw new Error(`no move to ${name}`)
        state = router.getRehydratedState(next, options)
    }
    return state.routes.map(route => route.name)
}

describe('signedInPagesRouter', () => {
    test('a link from a public page does not add a second screen of the signed-in pages', () => {
        expect(namesAfter('p/page', 'a/(app)')).toEqual(['a/(app)'])
    })

    test('another screen is added as the stack does it', () => {
        expect(namesAfter('p/page')).toEqual(['a/(app)', 'p/page'])
    })
})
