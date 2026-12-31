// @vitest-environment happy-dom
//
// The order of three events that a device sends in its own time: the keyboard closes, another layer comes in front, and
// the frames before the cursor of the screen reader moves.
import { act, cleanup, render } from '@testing-library/react'
import { afterKeyboard } from '@tinycld/core/client/internal/lib/after-keyboard'
import { useFrontLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import { Keyboard, Platform } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

const webOS = Platform.OS
let hides: Set<() => void>

function Layer({ isOpen }: { isOpen: boolean }) {
    useFrontLayer(isOpen, 'root')
    return null
}
const layers = (isQuestionOpen: boolean) =>
    h('div', null, h(Layer, { isOpen: true }), h(Layer, { isOpen: isQuestionOpen }))

function start({ isKeyboardOpen }: { isKeyboardOpen: boolean }) {
    vi.spyOn(Keyboard, 'isVisible').mockReturnValue(isKeyboardOpen)
    const { rerender } = render(layers(false))
    const cursor = vi.fn()
    // As `moveFocus`: it asks a frame later
    const cancel = afterKeyboard(isStillWanted =>
        requestAnimationFrame(() => {
            if (isStillWanted?.() !== false) cursor()
        })
    )
    return { cursor, cancel, setQuestion: (isOpen: boolean) => rerender(layers(isOpen)) }
}

const hideKeyboard = () => act(() => hides.forEach(listener => void listener()))
const runFrames = (count: number) => act(() => vi.advanceTimersByTime(count * 16))

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    setOS('android')
    hides = new Set()
    vi.spyOn(Keyboard, 'addListener').mockImplementation(((_: string, listener: () => void) => {
        hides.add(listener)
        return { remove: () => hides.delete(listener) }
    }) as unknown as typeof Keyboard.addListener)
})

afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    Platform.OS = webOS
})

test('the cursor moves one time, after the keyboard closed', () => {
    const { cursor } = start({ isKeyboardOpen: true })
    runFrames(10)
    expect(cursor).not.toHaveBeenCalled()
    hideKeyboard()
    runFrames(3)
    expect(cursor).toHaveBeenCalledTimes(1)
    expect(hides.size).toBe(0)
})

test('with no keyboard, the cursor moves after some frames', () => {
    const { cursor } = start({ isKeyboardOpen: false })
    runFrames(4)
    expect(cursor).toHaveBeenCalledTimes(1)
    expect(hides.size).toBe(0)
})

// The keyboard stays for the password of the question, and closes when the user is somewhere else
test('a question that opens before the keyboard closes ends the move for good', () => {
    const { cursor, setQuestion } = start({ isKeyboardOpen: true })
    setQuestion(true)
    expect(hides.size).toBe(0)
    setQuestion(false)
    hideKeyboard()
    runFrames(4)
    expect(cursor).not.toHaveBeenCalled()
})

test.each([
    0, 1,
])('a question that opens %i frames after the keyboard closed keeps the cursor', frames => {
    const { cursor, setQuestion } = start({ isKeyboardOpen: true })
    hideKeyboard()
    runFrames(frames)
    setQuestion(true)
    runFrames(4)
    expect(cursor).not.toHaveBeenCalled()
})

test('after the last move, another layer no more ends it', () => {
    vi.spyOn(Keyboard, 'isVisible').mockReturnValue(false)
    const { rerender } = render(layers(false))
    let isStillWanted: (() => boolean) | undefined
    afterKeyboard(asked => {
        isStillWanted = asked
    })
    runFrames(4)
    expect(isStillWanted?.()).toBe(true)
    // With the watch still on, the layer would end the move that is done
    rerender(layers(true))
    expect(isStillWanted?.()).toBe(true)
})

test('after a cancel, no keyboard moves the cursor', () => {
    const { cursor, cancel } = start({ isKeyboardOpen: true })
    cancel()
    expect(hides.size).toBe(0)
    runFrames(4)
    expect(cursor).not.toHaveBeenCalled()
})

test('web moves the focus at once', () => {
    Platform.OS = webOS
    const move = vi.fn()
    afterKeyboard(move)
    expect(move).toHaveBeenCalledTimes(1)
})
