import { dropUsedNestedParams } from '@tinycld/core/client/internal/lib/used-nested-params'
import { describe, expect, it } from 'vitest'

describe('dropUsedNestedParams', () => {
    it('drops the page to open of a route that has its state, at each depth', () => {
        const inner = { screen: 'index', params: {}, initial: true }
        const outer: Record<string, unknown> = { screen: '(app)', params: { screen: 'reports' } }
        const state = {
            routes: [
                {
                    params: outer,
                    state: { routes: [{ params: inner, state: { routes: [{}] } }] },
                },
            ],
        }
        dropUsedNestedParams(state)
        // The same objects: the history of the browser holds them too
        expect(outer).toEqual({})
        expect(inner).toEqual({})
    })

    it('keeps the page to open of a route that has no state yet, and each other parameter', () => {
        const waiting = { screen: 'index' }
        const view: Record<string, unknown> = { screen: 'x', tab: 'mine' }
        const own = { screen: 'a parameter of a page' }
        dropUsedNestedParams({
            routes: [{ params: waiting }, { params: view, state: { routes: [{ params: own }] } }],
        })
        expect(waiting).toEqual({ screen: 'index' })
        expect(view).toEqual({ tab: 'mine' })
        expect(own).toEqual({ screen: 'a parameter of a page' })
    })

    it('takes no state', () => {
        expect(() => dropUsedNestedParams(undefined)).not.toThrow()
    })
})
