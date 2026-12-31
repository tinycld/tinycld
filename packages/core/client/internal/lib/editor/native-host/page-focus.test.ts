import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createFocusInput } from './focus-input'
import { createPageFocus, SETTLE_MS } from './page-focus'

/** Longer than each step of a slow phone. */
const LONG_MS = 60_000

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => {
    vi.useRealTimers()
})

function setup(origin: { x: number; y: number } | null = { x: 10, y: 100 }) {
    const give = vi.fn()
    const giveEarly = vi.fn()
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
        giveEarly,
    })
    focus.setWritable(true)
    focus.watchInput()
    return { give, giveEarly, firsts, focus, input }
}
const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS)

test('the hidden input is wanted only while the page has the focus or will get it', async () => {
    const { focus, input } = setup()
    focus.show()
    await settle()
    expect(input.isWanted()).toBe(false)
    focus.focus('end')
    focus.note(true)
    await vi.advanceTimersByTimeAsync(LONG_MS)
    expect(input.isWanted()).toBe(true)
    // With no move, the focus is in another input or on another screen
    focus.note(false)
    expect(input.isWanted()).toBe(false)
})

type Focus = ReturnType<typeof setup>['focus']
type Input = ReturnType<typeof setup>['input']

/** A page with the focus, and then one reason to wait for the next word of it. */
const WAITS: Record<string, (focus: Focus, leave: () => void) => Promise<void> | void> = {
    'the next place of a moving page': (_focus, leave) => leave(),
    'the edit of another text': (focus, leave) => {
        leave()
        focus.reset()
    },
    'the answer of a page that got the focus': async (focus, leave) => {
        leave()
        focus.note(false)
        focus.show()
        await settle()
    },
}

async function waiting(name: string) {
    const all = setup()
    const { focus, input } = all
    // Android gives the focus of a page that moves to the hidden input
    input.note({ isWanted: true, isReady: true })
    const leave = focus.show()
    await settle()
    focus.focus('end')
    focus.note(true)
    input.noteFocus(true)
    await WAITS[name](focus, leave)
    return all
}

test.each(Object.keys(WAITS))('the hidden input waits for %s, however long', async name => {
    const { focus, input } = await waiting(name)
    const heard = vi.fn()
    input.subscribe(() => heard(input.isWanted()))
    await vi.advanceTimersByTimeAsync(LONG_MS)
    focus.note(false)
    focus.show()
    focus.focus('end')
    await vi.advanceTimersByTimeAsync(LONG_MS)
    input.noteFocus(false)
    focus.note(true)
    expect(heard).not.toHaveBeenCalled()
    expect(input.isWanted()).toBe(true)
    focus.note(false)
    expect(input.isWanted()).toBe(false)
})

const ENDS: Record<string, (focus: Focus, input: Input) => void> = {
    'the edit ends': focus => focus.setWritable(false),
    'the page is lost or the app goes to the background': focus => focus.endHold(),
}

test.each(
    Object.keys(WAITS).flatMap(wait => Object.keys(ENDS).map(end => [wait, end] as const))
)('the wait for %s ends when %s', async (wait, end) => {
    const { focus, input } = await waiting(wait)
    expect(input.isWanted()).toBe(true)
    ENDS[end](focus, input)
    expect(input.isWanted()).toBe(false)
    focus.setWritable(true)
    await vi.advanceTimersByTimeAsync(LONG_MS)
    expect(input.isWanted()).toBe(false)
})

test.each([
    'the next place of a moving page',
    'the edit of another text',
])('the wait for %s ends when the user presses another input', async name => {
    const { focus, input, give } = await waiting(name)
    give.mockClear()
    input.noteFocus(false)
    expect(input.isWanted()).toBe(false)
    // The page must not take the focus from that input
    focus.show()
    await settle()
    expect(give).not.toHaveBeenCalled()
})

// Android ignores an input that asks for the keyboard while the window of a menu has the focus
test('a focus from a row of a menu is given again, as a first one, when the window of the app has the focus', async () => {
    const { focus, input, give, firsts } = setup()
    focus.show()
    await settle()
    input.noteWindow(false)
    focus.focus('end')
    focus.note(true)
    // An editor in a popover: its own window has the focus
    expect(give).toHaveBeenCalledOnce()
    input.noteWindow(true)
    input.noteWindow(false)
    input.noteWindow(true)
    expect(give.mock.calls).toEqual([['end'], ['keep']])
    expect(firsts).toEqual([true, true])
})

const NOT_AGAIN: Record<string, (focus: Focus, input: Input) => void> = {
    'the edit ended': focus => focus.setWritable(false),
    'another edit began': focus => focus.reset(),
    'the app was in the background': focus => focus.endHold(),
    'the user went to another input': (_focus, input) => input.lookAtOthers(() => ({})),
}

test.each(Object.keys(NOT_AGAIN))('that focus is not given again when %s', async name => {
    const { focus, input, give } = setup()
    focus.show()
    await settle()
    input.noteWindow(false)
    focus.focus('end')
    NOT_AGAIN[name](focus, input)
    input.noteWindow(true)
    await settle()
    expect(give).toHaveBeenCalledOnce()
})

test('a window that comes back gives no focus that nobody asked for behind it', async () => {
    const { focus, input, give } = setup()
    focus.show()
    await settle()
    focus.focus('end')
    focus.note(true)
    input.noteWindow(false)
    input.noteWindow(true)
    expect(give).toHaveBeenCalledOnce()
})

test.each([
    ['is not given when the user goes to another input in the meantime', true],
    ['is given when that input had the focus at the request', false],
])('a request that waits for the place of the page %s', async (_, isAfter) => {
    const { focus, input, give } = setup()
    const ended = vi.fn()
    let other: object | null = isAfter ? null : {}
    input.lookAtOthers(() => other)
    input.wantForPress({ onEnd: ended })
    focus.show()
    focus.focus({ x: 20, y: 200 })
    if (isAfter) other = {}
    await settle()
    expect(give).toHaveBeenCalledTimes(isAfter ? 0 : 1)
    expect(ended).toHaveBeenCalledTimes(isAfter ? 1 : 0)
    expect(input.isWanted()).toBe(!isAfter)
})

// The hidden input loses the focus to the page itself
test('a page that got the focus from us does not end its own wait', async () => {
    const { input } = await waiting('the answer of a page that got the focus')
    input.noteFocus(false)
    expect(input.isWanted()).toBe(true)
})

// The page loses the focus and gets it back in one step, so it only answers that it has it
test('after a move with no word about the loss, a page that loses the focus ends the wait', async () => {
    const { focus, input, give } = setup()
    const leave = focus.show()
    await settle()
    focus.focus('end')
    focus.note(true)
    leave()
    input.noteFocus(true)
    focus.show()
    await settle()
    input.noteFocus(false)
    focus.note(true)
    expect(input.isWanted()).toBe(true)
    // The user goes to another input, and the editor moves
    focus.note(false)
    expect(input.isWanted()).toBe(false)
    give.mockClear()
    focus.show()
    await settle()
    expect(give).not.toHaveBeenCalled()
})

test('a page that lost the focus in a move, and did not say it yet, is waited for', async () => {
    const { focus, input } = setup()
    const leave = focus.show()
    await settle()
    focus.note(true)
    leave()
    focus.show()
    input.noteFocus(true)
    await settle()
    // The word about the move comes after the page got the focus again
    focus.note(false)
    expect(input.isWanted()).toBe(true)
    focus.note(true)
    focus.note(false)
    expect(input.isWanted()).toBe(false)
})

test('the hidden input is wanted while the editor is measured, and a new edit ends that', async () => {
    const input = createFocusInput()
    const focus = createPageFocus({
        input,
        place: () => new Promise(() => {}),
        give: vi.fn(),
        giveEarly: vi.fn(),
    })
    focus.setWritable(true)
    focus.show()
    await settle()
    focus.focus({ x: 30, y: 150 })
    await vi.advanceTimersByTimeAsync(LONG_MS)
    expect(input.isWanted()).toBe(true)
    focus.setWritable(false)
    focus.reset()
    focus.setWritable(true)
    expect(input.isWanted()).toBe(false)
})

test('the page gets the early keys after its focus', async () => {
    const { focus, input, give, giveEarly } = setup()
    focus.show()
    focus.focus('end')
    input.noteFocus(true)
    input.noteText('he')
    await settle()
    expect(give).toHaveBeenCalledOnce()
    expect(giveEarly).not.toHaveBeenCalled()
    input.noteFocus(false)
    expect(giveEarly.mock.calls).toEqual([['he']])
})

test('the keys of a move go to the page also when it says that it has the focus before the blur', async () => {
    const { focus, input, giveEarly } = setup()
    const leave = focus.show()
    await settle()
    focus.note(true)
    leave()
    focus.show()
    input.noteFocus(true)
    input.noteText('he')
    await settle()
    focus.note(true)
    input.noteFocus(false)
    expect(giveEarly.mock.calls).toEqual([['he']])
})

test('the user who goes to another input takes no early keys to the page', async () => {
    const { focus, input, giveEarly } = setup()
    focus.show()
    focus.focus('end')
    input.noteFocus(true)
    input.noteText('he')
    input.noteFocus(false)
    await settle()
    expect(giveEarly).not.toHaveBeenCalled()
})

test('an edit after one with no focus waits for nothing', () => {
    const { focus, input } = setup()
    focus.show()
    focus.reset()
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

test('a press of an edit that ends while the editor is measured gives no focus', async () => {
    const { focus, give } = setup()
    focus.show()
    await settle()
    focus.focus({ x: 30, y: 150 })
    focus.setWritable(false)
    await settle()
    expect(give).not.toHaveBeenCalled()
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
    // Nothing changed in the page, and it answers with the same state
    focus.focus('keep')
    focus.note(true)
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

test('a focus that comes from an input counts as a first one, one time', async () => {
    const { focus, firsts } = setup()
    focus.show()
    await settle()
    focus.focus('end')
    focus.note(true)
    focus.focus('keep', true)
    focus.note(true)
    focus.focus('keep')
    expect(firsts).toEqual([true, true, false])
})

test('a press of the user that replaces a waiting request from an input does not count as a first one', async () => {
    const { focus, firsts } = setup()
    focus.show()
    await settle()
    focus.focus('end')
    focus.note(true)
    // The page moves, so the request waits
    focus.show()
    focus.focus('keep', true)
    focus.focus('end')
    await settle()
    expect(firsts).toEqual([true, false])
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
