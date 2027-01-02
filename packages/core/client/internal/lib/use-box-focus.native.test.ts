// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useBoxFocus } from './use-box-focus'

const { Platform, cursor } = vi.hoisted(() => ({ Platform: { OS: 'android' }, cursor: vi.fn() }))

// Node cannot load its native files
vi.mock('react-native', () => ({
    Platform,
    AccessibilityInfo: { sendAccessibilityEvent: (target: unknown) => cursor(target) },
}))

beforeEach(() => vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] }))

afterEach(() => {
    cleanup()
    vi.useRealTimers()
    cursor.mockClear()
})

it('gives the box no name on native, and the cursor to the text in it', () => {
    const { result } = renderHook(() => useBoxFocus('Signed-in devices'))
    expect(result.current.boxProps).not.toHaveProperty('accessibilityLabel')
    const text = { isConnected: true }
    Object.assign(result.current.textRef, { current: text })
    Object.assign(result.current.boxProps.ref, { current: {} })
    result.current.focus()
    vi.advanceTimersByTime(100)
    expect(cursor.mock.calls).toEqual([[text]])
})
