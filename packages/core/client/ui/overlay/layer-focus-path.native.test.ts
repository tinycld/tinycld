// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { setPageReader } from '@tinycld/core/client/internal/lib/page-focus'
import { useLayerFocus } from '@tinycld/core/client/ui/overlay/focus'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// Node cannot load its native files
vi.mock('react-native', () => ({
    Platform: { OS: 'android' },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    TextInput: { State: { currentlyFocusedInput: () => null, blurTextInput: () => {} } },
    AccessibilityInfo: { sendAccessibilityEvent: () => {} },
}))

let path = '/a/settings'

beforeEach(() => {
    path = '/a/settings'
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    setPageReader({ isKnown: () => true, readPath: () => path })
})

afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

/** A Drawer and a Sheet both use this hook. Each turns it off at its close, and when the user leaves its page. */
function openLayer() {
    const restore = vi.fn()
    const hook = renderHook(
        ({ isActive }) => useLayerFocus({ isActive, container: null, onRestoreFocus: restore }),
        { initialProps: { isActive: true } }
    )
    const close = () => {
        hook.rerender({ isActive: false })
        vi.advanceTimersByTime(100)
    }
    return { restore, close, unmount: hook.unmount }
}

it('gives the cursor back at a close on the same page', () => {
    const layer = openLayer()
    layer.close()
    expect(layer.restore).toHaveBeenCalledTimes(1)
})

it('gives no cursor back when the path changed, at a close and at the end of the owner', () => {
    const closed = openLayer()
    const gone = openLayer()
    path = '/a/notes'
    closed.close()
    gone.unmount()
    vi.advanceTimersByTime(100)
    expect(closed.restore).not.toHaveBeenCalled()
    expect(gone.restore).not.toHaveBeenCalled()
})
