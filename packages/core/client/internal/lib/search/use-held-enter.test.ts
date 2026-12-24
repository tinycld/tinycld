// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { useHeldEnter } from '@tinycld/core/client/internal/lib/search/use-held-enter'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(cleanup)

const SEARCHING = { typedId: 'budget', canOpen: false, isSearching: true }
const FOUND = { typedId: 'budget', canOpen: true, isSearching: false }

function start(state: typeof SEARCHING) {
    const open = vi.fn()
    const view = renderHook(useHeldEnter, { initialProps: { ...state, open } })
    return {
        open,
        enter: () => act(() => view.result.current.enter()),
        forget: () => act(() => view.result.current.forget()),
        next: (next: typeof SEARCHING) => view.rerender({ ...next, open }),
    }
}

it('opens at once when the rows are of the typed text', () => {
    const { open, enter } = start(FOUND)
    enter()
    expect(open).toHaveBeenCalledOnce()
})

it('waits for the rows of the typed text, and opens one time', () => {
    const { open, enter, next } = start(SEARCHING)
    enter()
    expect(open).not.toHaveBeenCalled()
    // The first package answered, and another one still runs
    next({ ...FOUND, isSearching: true })
    expect(open).toHaveBeenCalledOnce()
    next(FOUND)
    expect(open).toHaveBeenCalledOnce()
})

it('waits through an answer with no rows, until the search ends', () => {
    const { open, enter, next } = start(SEARCHING)
    enter()
    next({ ...SEARCHING })
    next({ ...SEARCHING, isSearching: false })
    // The same text gives rows later, such as after a new try
    next(FOUND)
    expect(open).not.toHaveBeenCalled()
})

it('opens nothing after another key', () => {
    const { open, enter, forget, next } = start(SEARCHING)
    enter()
    forget()
    next(FOUND)
    expect(open).not.toHaveBeenCalled()
})

it('opens nothing for another text, also when the first text comes back', () => {
    const { open, enter, next } = start(SEARCHING)
    enter()
    next({ ...FOUND, typedId: 'budgets' })
    next(FOUND)
    expect(open).not.toHaveBeenCalled()
})

it('holds nothing when no search runs', () => {
    const { open, enter, next } = start({ ...SEARCHING, isSearching: false })
    enter()
    next(FOUND)
    expect(open).not.toHaveBeenCalled()
})
