import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createFocusInput, onDrawn } from './focus-input'

const ENABLED = { isWanted: true, isReady: true }

test('the input is wanted until the last page ends its own', () => {
    const input = createFocusInput()
    const heard = vi.fn()
    input.subscribe(heard)
    expect(input.isWanted()).toBe(false)
    const endFirst = input.want()
    const endSecond = input.want()
    endFirst()
    endFirst()
    expect(input.isWanted()).toBe(true)
    endSecond()
    expect(input.isWanted()).toBe(false)
    expect(heard).toHaveBeenCalledTimes(2)
})

test('with no input on the device, nothing waits', () => {
    const input = createFocusInput()
    input.want()
    expect(input.isReady()).toBe(true)
})

test('an input is ready only when the device has it enabled', () => {
    const input = createFocusInput()
    input.note({ isWanted: false, isReady: true })
    const end = input.want()
    expect(input.isReady()).toBe(false)
    input.note({ isWanted: true, isReady: false })
    expect(input.isReady()).toBe(false)
    input.note(ENABLED)
    expect(input.isReady()).toBe(true)
    end()
    input.note({ isWanted: false, isReady: false })
    expect(input.isReady()).toBe(false)
    input.note(null)
    expect(input.isReady()).toBe(true)
})

test('a blur is told only when the input had the focus', () => {
    const input = createFocusInput()
    const heard = vi.fn()
    const end = input.onBlur(heard)
    input.noteFocus(false)
    expect(heard).not.toHaveBeenCalled()
    input.noteFocus(true)
    input.noteFocus(false)
    input.noteFocus(false)
    expect(heard).toHaveBeenCalledOnce()
    end()
    input.noteFocus(true)
    input.noteFocus(false)
    expect(heard).toHaveBeenCalledOnce()
})

test('the need of a press ends when the input loses the focus, and the need of a page stays', () => {
    const input = createFocusInput()
    const endPress = input.wantForPress()
    input.noteFocus(false)
    expect(input.isWanted()).toBe(true)
    const endPage = input.want()
    input.noteFocus(true)
    input.noteFocus(false)
    expect(input.isWanted()).toBe(true)
    endPage()
    expect(input.isWanted()).toBe(false)
    endPress()
    expect(input.isWanted()).toBe(false)
})

test('the app in the background ends the need of each press', () => {
    const input = createFocusInput()
    input.wantForPress()
    input.wantForPress()
    input.endPresses()
    expect(input.isWanted()).toBe(false)
})

test('a press is told one time, when the device has the input enabled', () => {
    const input = createFocusInput()
    const heard = vi.fn()
    input.onPress(heard)
    input.note({ isWanted: false, isReady: true })
    const end = input.wantForPress()
    input.note({ isWanted: true, isReady: false })
    expect(heard).not.toHaveBeenCalled()
    input.note(ENABLED)
    input.note({ ...ENABLED })
    expect(heard).toHaveBeenCalledOnce()
    // The input is enabled already
    input.wantForPress()
    expect(heard).toHaveBeenCalledTimes(2)
    end()
})

test('with no hidden input, as on iOS, a press is told at once, and if its page is ready', () => {
    const input = createFocusInput()
    const heard = vi.fn()
    input.onPress(heard)
    input.want()
    expect(heard).not.toHaveBeenCalled()
    input.wantForPress({ isPageReady: false })
    input.wantForPress({ isPageReady: true })
    expect(heard.mock.calls).toEqual([[false], [true]])
})

test('the owner of a press hears of an end that it did not ask for', () => {
    const input = createFocusInput()
    const heard = vi.fn()
    input.wantForPress({ onEnd: heard })()
    input.endPresses()
    expect(heard).not.toHaveBeenCalled()
    input.wantForPress({ onEnd: heard })
    input.endPresses()
    input.endPresses()
    expect(heard).toHaveBeenCalledOnce()
})

test('it knows of the focus of another input only while the app can look', () => {
    const input = createFocusInput()
    expect(input.otherFocused()).toBeNull()
    const other = {}
    const end = input.lookAtOthers(() => other)
    expect(input.otherFocused()).toBe(other)
    end()
    expect(input.otherFocused()).toBeNull()
})

test('a press that ended before the input is enabled is not told', () => {
    const input = createFocusInput()
    const heard = vi.fn()
    input.onPress(heard)
    input.note({ isWanted: false, isReady: true })
    input.wantForPress()()
    input.want()
    input.note(ENABLED)
    expect(heard).not.toHaveBeenCalled()
})

test('a press ends when the user goes to another input before the hidden input is enabled', () => {
    const input = createFocusInput()
    const heard = vi.fn()
    const ended = vi.fn()
    let other: object | null = null
    input.lookAtOthers(() => other)
    input.onPress(heard)
    input.note({ isWanted: false, isReady: true })
    input.wantForPress({ onEnd: ended })
    other = {}
    input.note(ENABLED)
    expect(heard).not.toHaveBeenCalled()
    expect(ended).toHaveBeenCalledOnce()
    expect(input.isWanted()).toBe(false)
})

test('a press goes on when the other input had the focus before it', () => {
    const input = createFocusInput()
    const heard = vi.fn()
    const other = {}
    input.lookAtOthers(() => other)
    input.onPress(heard)
    input.note({ isWanted: false, isReady: true })
    input.wantForPress()
    input.note(ENABLED)
    expect(heard).toHaveBeenCalledOnce()
    expect(input.isWanted()).toBe(true)
})

test('the end of another window is told one time', () => {
    const input = createFocusInput()
    const heard = vi.fn()
    input.onWindowBack(heard)
    input.noteWindow(true)
    input.noteWindow(false)
    expect(input.hasWindow()).toBe(false)
    expect(heard).not.toHaveBeenCalled()
    input.noteWindow(true)
    input.noteWindow(true)
    expect(input.hasWindow()).toBe(true)
    expect(heard).toHaveBeenCalledOnce()
})

/** An input that is enabled and has the focus, for one edit. */
function typing() {
    const input = createFocusInput()
    const end = input.want()
    input.noteFocus(true)
    return { input, end }
}

test('the page takes one time what the user typed before the blur, and only the new part after the next one', () => {
    const { input } = typing()
    input.noteText('h')
    input.noteText('he')
    expect(input.takeEarly()).toBe('')
    input.noteFocus(false)
    expect(input.takeEarly()).toBe('he')
    expect(input.takeEarly()).toBe('')
    input.noteFocus(true)
    input.noteText('hell')
    input.noteFocus(false)
    expect(input.takeEarly()).toBe('ll')
})

test('a text that the user deletes again is no early key', () => {
    const { input } = typing()
    input.noteText('one')
    input.noteFocus(false)
    input.takeEarly()
    input.noteFocus(true)
    input.noteText('on')
    input.noteText('ona')
    input.noteFocus(false)
    expect(input.takeEarly()).toBe('a')
})

test('the keys of an edit that is over do not come in the next one, also when Android sends them late', () => {
    const { input, end } = typing()
    input.noteText('old')
    input.noteFocus(false)
    end()
    expect(input.takeEarly()).toBe('')
    input.noteText('older')
    input.want()
    input.noteFocus(true)
    input.noteText('oldernew')
    input.noteFocus(false)
    expect(input.takeEarly()).toBe('new')
})

test('a work after a press waits until the hidden input was told of it', async () => {
    const input = createFocusInput()
    const steps: string[] = []
    input.onPress(() => steps.push('told'))
    await input.afterPress()
    input.note({ isWanted: false, isReady: true })
    input.wantForPress()
    const wait = input.afterPress().then(() => steps.push('work'))
    await Promise.resolve()
    expect(steps).toEqual([])
    input.note(ENABLED)
    await wait
    expect(steps).toEqual(['told', 'work'])
})

test('the wait after a press ends with the press', async () => {
    const input = createFocusInput()
    input.note({ isWanted: false, isReady: true })
    const end = input.wantForPress()
    const wait = input.afterPress()
    end()
    await expect(wait).resolves.toBeUndefined()
})

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

test('the device has the changes after the second frame', () => {
    const frames: (() => void)[] = []
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const callback = vi.fn()
    onDrawn(callback)
    frames.shift()?.()
    expect(callback).not.toHaveBeenCalled()
    frames.shift()?.()
    expect(callback).toHaveBeenCalledOnce()
})
