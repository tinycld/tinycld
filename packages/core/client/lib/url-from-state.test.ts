import { type NavRoute, type NavState, urlFromState } from '@tinycld/core/client/lib/url-from-state'
import { describe, expect, it } from 'vitest'

// Navigation states in the shape One builds them: the root layout, the app
// layout, the package's tab route, then the package's own navigators.
function appState(packageRoute: NavRoute): NavState {
    return {
        index: 0,
        routes: [
            {
                name: '',
                state: {
                    index: 0,
                    routes: [
                        {
                            name: 'a/(app)',
                            params: { screen: 'tasks', params: { screen: 'index', params: {} } },
                            state: { index: 0, routes: [packageRoute] },
                        },
                    ],
                },
            },
        ],
    }
}

// A note opened by a link: every URL param is on every route of the path.
const linkedNoteParams = {
    notebook: 'NB',
    note: 'NB-1',
    screen: '[note]',
    params: { notebook: 'NB', note: 'NB-1' },
}

function notebookRoute(leaf: NavRoute): NavRoute {
    return {
        name: 'notes',
        params: { notebook: 'NB', note: 'NB-1', screen: '[notebook]', params: linkedNoteParams },
        state: {
            index: 0,
            routes: [
                {
                    name: '[notebook]',
                    params: linkedNoteParams,
                    state: { index: 0, routes: [leaf] },
                },
            ],
        },
    }
}

describe('urlFromState', () => {
    it('reads a note opened by a link', () => {
        const state = appState(
            notebookRoute({ name: '[note]', params: { notebook: 'NB', note: 'NB-1' } })
        )
        expect(urlFromState(state)).toEqual({
            pathname: '/a/notes/NB/NB-1',
            params: { notebook: 'NB', note: 'NB-1' },
            href: '/a/notes/NB/NB-1',
        })
    })

    // The case the global params get wrong: the note is closed, but the
    // notebook's parent routes still carry the params of the link that opened it.
    it('drops the param of a closed note that its parent routes still carry', () => {
        const state = appState(notebookRoute({ name: 'index', params: { notebook: 'NB' } }))
        expect(urlFromState(state)).toEqual({
            pathname: '/a/notes/NB',
            params: { notebook: 'NB' },
            href: '/a/notes/NB',
        })
    })

    it('puts query params in the href, not the pathname', () => {
        const state = appState({ name: 'tasks', params: { list: 'done', label: 'a b' } })
        expect(urlFromState(state)).toEqual({
            pathname: '/a/tasks',
            params: { list: 'done', label: 'a b' },
            href: '/a/tasks?list=done&label=a+b',
        })
    })

    it('follows a navigator that has not rendered yet', () => {
        const state = appState({
            name: 'notes',
            params: {
                notebook: 'NB',
                note: 'NB-1',
                screen: '[notebook]',
                params: linkedNoteParams,
            },
        })
        expect(urlFromState(state).pathname).toBe('/a/notes/NB/NB-1')
        expect(urlFromState(state).params).toEqual({ notebook: 'NB', note: 'NB-1' })
    })

    it('takes the last route of a state that has no index yet', () => {
        const state: NavState = { routes: [{ name: 'index' }, { name: 'settings' }] }
        expect(urlFromState(state).pathname).toBe('/settings')
    })

    it('reads catch-all segments and the not-found route', () => {
        const files = appState({ name: 'files/[...path]', params: { path: ['docs', 'q3'] } })
        expect(urlFromState(files).pathname).toBe('/a/files/docs/q3')
        expect(urlFromState({ routes: [{ name: '+not-found', path: '/nope' }] }).pathname).toBe(
            '/nope'
        )
    })
})
