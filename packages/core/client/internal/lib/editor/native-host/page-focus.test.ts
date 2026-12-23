import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPageFocus, SETTLE_MS } from './page-focus'

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => {
    vi.useRealTimers()
})

function setup(origin: { x: number; y: number } | null = { x: 10, y: 100 }) {
    const give = vi.fn()
    return { give, focus: createPageFocus({ place: async () => origin, give }) }
}
const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS)

test('a request waits until the page has a place for some time', async () => {
    const { focus, give } = setup()
    focus.focus('end')
    await settle()
    expect(give).not.toHaveBeenCalled()
    focus.show()
    await vi.advanceTimersByTimeAsync(SETTLE_MS - 1)
    expect(give).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(give.mock.calls).toEqual([['end']])
    focus.focus('start')
    expect(give).toHaveBeenLastCalledWith('start')
})

test('a point of the window becomes a point of the page', async () => {
    const { focus, give } = setup()
    focus.show()
    focus.focus({ x: 30, y: 150 })
    await settle()
    expect(give.mock.calls).toEqual([[{ x: 20, y: 50 }]])
})

test('a point with no place of the editor is the end of the text', async () => {
    const { focus, give } = setup(null)
    focus.show()
    focus.focus({ x: 30, y: 150 })
    await settle()
    expect(give.mock.calls).toEqual([['end']])
})

test('the last request wins, also while the editor is measured', async () => {
    const { focus, give } = setup()
    focus.show()
    await settle()
    focus.focus({ x: 30, y: 150 })
    focus.focus('start')
    await settle()
    expect(give.mock.calls).toEqual([['start']])
})

test('a page that had the focus gets it back after a move, with the caret where it was', async () => {
    const { focus, give } = setup()
    const leave = focus.show()
    await settle()
    focus.note(true)
    leave()
    focus.note(false)
    focus.show()
    await settle()
    expect(give.mock.calls).toEqual([['keep']])
})

test('the next edit does not get the focus of the last one', async () => {
    const { focus, give } = setup()
    const leave = focus.show()
    await settle()
    focus.note(true)
    leave()
    focus.show()
    focus.focus('end')
    focus.reset()
    await settle()
    expect(give).not.toHaveBeenCalled()
})
