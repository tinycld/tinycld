// @vitest-environment happy-dom
//
// On web a page goes away with its state, so no e2e reaches this. On native the page stays mounted below the next one.
import { act, renderHook } from '@testing-library/react'
import { useShownSecret } from '@tinycld/core/client/internal/lib/use-shown-secret'
import { beforeEach, expect, test, vi } from 'vitest'

const page = vi.hoisted(() => ({
    effect: null as null | (() => undefined | (() => void)),
    stop: undefined as undefined | (() => void),
    focus: () => {
        page.stop = page.effect?.() ?? undefined
    },
    blur: () => page.stop?.(),
}))
vi.mock('one', () => ({
    useFocusEffect: (effect: () => undefined | (() => void)) => {
        // The first one, as the real hook keeps it while its dependencies stay the same
        page.effect ??= effect
    },
}))

beforeEach(() => {
    page.effect = null
    page.stop = undefined
})

test('the secret goes away when the user leaves the page, and does not come back', () => {
    const { result } = renderHook(() => useShownSecret<string>())
    act(page.focus)
    act(() => result.current.show('key'))
    expect(result.current.secret).toBe('key')
    act(page.blur)
    expect(result.current.secret).toBeNull()
    act(page.focus)
    expect(result.current.secret).toBeNull()
})

test('an answer that comes after the user left is dropped', () => {
    const { result } = renderHook(() => useShownSecret<string>())
    act(page.focus)
    act(page.blur)
    act(() => result.current.show('late'))
    act(page.focus)
    expect(result.current.secret).toBeNull()
    act(() => result.current.show('new'))
    expect(result.current.secret).toBe('new')
    act(result.current.hide)
    expect(result.current.secret).toBeNull()
})
