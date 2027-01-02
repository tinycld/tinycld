import { CommonActions, StackRouter } from '@react-navigation/routers'
import {
    signedInPagesRouter,
    withoutQuery,
} from '@tinycld/core/client/internal/lib/signed-in-pages-router'
import { describe, expect, test } from 'vitest'

const original = StackRouter({})
const router = { ...original, ...signedInPagesRouter(original) }

/** The screens of a stack that starts at `start`, after the moves that a link or a button makes. */
function namesAfter(start: string, ...names: string[]) {
    const screens = ['a/(app)', 'p/page', 'a/setup/[step]', 'a/setup/index']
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

describe('withoutQuery', () => {
    const every = { q: 'private', from: 'private', '#': 'private' }

    test('keeps only path params on every route, also in params that name a nested screen', () => {
        const state = {
            routes: [
                {
                    key: 'app',
                    name: 'a/(app)',
                    path: '/a/things/7?q=private',
                    params: {
                        ...every,
                        id: '7',
                        screen: 'things/[id]',
                        params: { ...every, id: '7' },
                    },
                },
                { key: 'link', name: 'p/notes/[token]', params: { ...every, token: 't' } },
                { key: 'files', name: 'a/files/[...rest]', params: { rest: ['a', 'b'], ...every } },
            ],
        }
        expect(withoutQuery(state)).toEqual({
            routes: [
                {
                    key: 'app',
                    name: 'a/(app)',
                    params: { id: '7', screen: 'things/[id]', params: { id: '7' } },
                },
                { key: 'link', name: 'p/notes/[token]', params: { token: 't' } },
                { key: 'files', name: 'a/files/[...rest]', params: { rest: ['a', 'b'] } },
            ],
        })
    })

    test('puts back the kept state of a navigator that left the screen', () => {
        const nested = { routes: [{ name: '[id]', params: { id: '7', ...every } }] }
        const state = {
            preloadedRoutes: [{ name: 'a/(app)', params: every }],
            routes: [{ key: 'app', name: 'a/(app)', params: { ...every, screen: 'old' } }],
        }
        expect(withoutQuery(state, new Map([['app', nested]]))).toEqual({
            preloadedRoutes: [],
            routes: [
                {
                    key: 'app',
                    name: 'a/(app)',
                    params: {},
                    state: { routes: [{ name: '[id]', params: { id: '7' } }] },
                },
            ],
        })
    })
})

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
        // The page of the setup token too: the setup is over for it as well
        expect(namesAfter('a/setup/index', 'a/(app)')).toEqual(['a/(app)'])
    })

    test('a preload of the signed-in pages keeps the step of the setup that is shown', () => {
        const routeNames = ['a/setup/[step]', 'a/(app)']
        const options = { routeNames, routeParamList: {}, routeGetIdList: {} }
        const state = router.getInitialState(options)
        const next = router.getStateForAction(state, CommonActions.preload('a/(app)'), options)
        expect(next?.routes[next.index ?? -1]?.name).toBe('a/setup/[step]')
    })
})
