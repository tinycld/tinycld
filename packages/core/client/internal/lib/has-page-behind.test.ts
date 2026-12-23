import { hasPageBehind } from '@tinycld/core/client/internal/lib/has-page-behind'
import { expect, it } from 'vitest'

const stack = (index: number, routes: object[]) => ({ type: 'stack', index, routes })

it('is true when a stack on the way to the page can go back, at each depth', () => {
    expect(hasPageBehind(stack(1, [{}, {}]))).toBe(true)
    const inner = stack(1, [{}, {}])
    expect(hasPageBehind({ index: 0, routes: [{ state: stack(0, [{ state: inner }]) }] })).toBe(
        true
    )
    expect(hasPageBehind(stack(1, [{}, { state: stack(0, [{}]) }]))).toBe(true)
})

it('is false for the first page, a stack that is not on the screen, and a navigator that is no stack', () => {
    expect(hasPageBehind(undefined)).toBe(false)
    expect(hasPageBehind(stack(0, [{ state: stack(0, [{}]) }]))).toBe(false)
    expect(hasPageBehind({ index: 1, routes: [{ state: stack(1, [{}, {}]) }, {}] })).toBe(false)
})

// A state that One made from an address has no index: the last page is then the one on the screen
it('reads a state with no index', () => {
    expect(hasPageBehind({ type: 'stack', routes: [{}, {}] })).toBe(true)
    expect(hasPageBehind({ type: 'stack', routes: [{}] })).toBe(false)
})
