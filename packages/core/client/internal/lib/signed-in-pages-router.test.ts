import { CommonActions, StackRouter } from '@react-navigation/routers'
import { signedInPagesRouter } from '@tinycld/core/client/internal/lib/signed-in-pages-router'
import { describe, expect, test } from 'vitest'

const original = StackRouter({})
const router = { ...original, ...signedInPagesRouter(original) }

/** The screens of a stack that starts at `start`, after the moves that a link or a button makes. */
function namesAfter(start: string, ...names: string[]) {
    const screens = ['a/(app)', 'p/page', 'a/setup/[step]']
    const options = {
        // A stack starts at its first screen
        routeNames: [start, ...screens.filter(name => name !== start)],
        routeParamList: {},
        routeGetIdList: {},
    }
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
        expect(namesAfter('a/(app)', 'p/page', 'a/(app)')).toEqual(['a/(app)'])
    })

    test('another screen is added as the stack does it', () => {
        expect(namesAfter('a/(app)', 'p/page')).toEqual(['a/(app)', 'p/page'])
    })

    test('the steps of the setup leave the stack when a signed-in page opens', () => {
        expect(namesAfter('a/setup/[step]', 'a/(app)')).toEqual(['a/(app)'])
        expect(namesAfter('p/page', 'a/setup/[step]', 'a/(app)')).toEqual(['p/page', 'a/(app)'])
    })
})
