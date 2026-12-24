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
    expect(input.hasFocus()).toBe(true)
    input.noteFocus(false)
    input.noteFocus(false)
    expect(heard).toHaveBeenCalledOnce()
    end()
    input.noteFocus(true)
    input.noteFocus(false)
    expect(heard).toHaveBeenCalledOnce()
    input.noteFocus(true)
    input.note(null)
    expect(input.hasFocus()).toBe(false)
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
