import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createFocusInput } from './focus-input'
import { createPageFocus, HOLD_MS, SETTLE_MS } from './page-focus'

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => {
    vi.useRealTimers()
})

function setup(origin: { x: number; y: number } | null = { x: 10, y: 100 }) {
    const give = vi.fn()
    /** For each focus that the page got, if it was the first one of its edit. */
    const firsts: boolean[] = []
    const input = createFocusInput()
    const focus = createPageFocus({
        input,
        place: async () => origin,
        give: (position, isFirst) => {
            give(position)
            firsts.push(isFirst)
        },
    })
    focus.setWritable(true)
    focus.watchInput()
    return { give, firsts, focus, input }
}
const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS)

test('the hidden input is wanted only while the page has the focus or will get it', async () => {
    const { focus, input } = setup()
    focus.show()
    await settle()
    expect(input.isWanted()).toBe(false)
    focus.focus('end')
    focus.note(true)
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    expect(input.isWanted()).toBe(true)
    focus.note(false)
    // The page can say it more than one time, and that is no new wait
    await vi.advanceTimersByTimeAsync(HOLD_MS - 1)
    focus.note(false)
    expect(input.isWanted()).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(input.isWanted()).toBe(false)
})

test('the hidden input is wanted during the whole move of a page', async () => {
    const { focus, input } = setup()
    const leave = focus.show()
    await settle()
    focus.note(true)
    leave()
    focus.note(false)
    await vi.advanceTimersByTimeAsync(HOLD_MS - 1)
    focus.show()
    await settle()
    await vi.advanceTimersByTimeAsync(HOLD_MS - 1)
    expect(input.isWanted()).toBe(true)
})

test('a page that never says that it got the focus does not hold the input', async () => {
    const { focus, input } = setup()
    focus.show()
    focus.focus('end')
    await settle()
    expect(input.isWanted()).toBe(true)
    await vi.advanceTimersByTimeAsync(HOLD_MS)
    expect(input.isWanted()).toBe(false)
})

test('the end of an edit ends the need for the input at once, and a late word of the page changes nothing', () => {
    const { focus, input } = setup()
    focus.show()
    focus.note(true)
    focus.setWritable(false)
    expect(input.isWanted()).toBe(false)
    focus.note(true)
    expect(input.isWanted()).toBe(false)
})

test('the page gets the focus only when the device lets the hidden input take it', async () => {
    const { focus, input, give } = setup()
    input.note({ isWanted: false, isReady: false })
    focus.show()
    await settle()
    focus.focus('end')
    await vi.advanceTimersByTimeAsync(1000)
    expect(give).not.toHaveBeenCalled()
    input.note({ isWanted: true, isReady: true })
    expect(give.mock.calls).toEqual([['end']])
})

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

test('a page gets the focus again when its move ends after it got the focus', async () => {
    const { focus, give } = setup()
    focus.show()
    focus.focus('end')
    await settle()
    // Before the page says that it has the focus, and after an older state of it
    focus.note(false)
    focus.noteLayout()
    await settle()
    expect(give.mock.calls).toEqual([['end'], ['keep']])
    // The text grows
    focus.noteLayout()
    await settle()
    expect(give).toHaveBeenCalledTimes(2)
})

test('a request waits for the end of a late move', async () => {
    const { focus, give } = setup()
    focus.show()
    focus.focus('end')
    await vi.advanceTimersByTimeAsync(SETTLE_MS - 1)
    focus.noteLayout()
    await vi.advanceTimersByTimeAsync(SETTLE_MS - 1)
    expect(give).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(give.mock.calls).toEqual([['end']])
})

test('a layout gives no focus to a page that has none', async () => {
    const { focus, give } = setup()
    focus.noteLayout()
    focus.show()
    await settle()
    focus.focus('end')
    focus.note(true)
    // The user goes to another input
    focus.note(false)
    focus.noteLayout()
    await settle()
    expect(give.mock.calls).toEqual([['end']])
})

test('a second focus of a page that has it already does not take the focus from another input later', async () => {
    const { focus, give } = setup()
    const leave = focus.show()
    focus.focus('end')
    await settle()
    focus.note(true)
    // The page says nothing now, because nothing changed in it
    focus.focus('keep')
    // The user goes to another input, and the editor moves
    focus.note(false)
    leave()
    focus.show()
    focus.noteLayout()
    await settle()
    expect(give.mock.calls).toEqual([['end'], ['keep']])
})

test('a page that moves before it says that it has the focus gets it at the next place', async () => {
    const { focus, give } = setup()
    const leave = focus.show()
    focus.focus('end')
    await settle()
    leave()
    focus.show()
    await settle()
    expect(give.mock.calls).toEqual([['end'], ['keep']])
})

// A press in an open edit, and a kept draft that shows
test('a focus is the first one of its edit until the page says that it has the focus', async () => {
    const { focus, firsts } = setup()
    focus.show()
    await settle()
    const press = async () => {
        focus.focus({ x: 30, y: 150 })
        await vi.advanceTimersByTimeAsync(1)
    }
    await press()
    // An older state of the page
    focus.note(false)
    await press()
    focus.note(true)
    await press()
    // The user goes to another input and comes back
    focus.note(false)
    await press()
    focus.reset()
    await press()
    expect(firsts).toEqual([true, true, false, false, true])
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
