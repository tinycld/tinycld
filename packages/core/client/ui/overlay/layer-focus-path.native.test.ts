// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { setPageReader } from '@tinycld/core/client/internal/lib/page-focus'
import { useLayerFocus } from '@tinycld/core/client/ui/overlay/focus'
import { useFrontLayer } from '@tinycld/core/client/ui/overlay/front-layer'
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
    return { restore, close, hook, unmount: hook.unmount }
}

it('gives the cursor back at a close on the same page', () => {
    const layer = openLayer()
    layer.close()
    expect(layer.restore).toHaveBeenCalledTimes(1)
})

const openOver = () => renderHook(() => useFrontLayer(true, 'root'))

it('gives no cursor back below a layer that opened before the frame', () => {
    const layer = openLayer()
    layer.hook.rerender({ isActive: false })
    openOver()
    vi.advanceTimersByTime(100)
    expect(layer.restore).not.toHaveBeenCalled()
})

// A press on a notification closes the list and opens the drawer of its record
it('gives no cursor back below a layer that opened in the commit of the close', () => {
    const restore = vi.fn()
    const { rerender } = renderHook(
        ({ isNext }) => {
            useLayerFocus({ isActive: !isNext, container: null, onRestoreFocus: restore })
            useFrontLayer(!isNext, 'sheet')
            useFrontLayer(isNext, 'root')
        },
        { initialProps: { isNext: false } }
    )
    rerender({ isNext: true })
    vi.advanceTimersByTime(100)
    expect(restore).not.toHaveBeenCalled()
})

// A Sheet notes the open layers for its own focus and is one of them: its own entry is not a new layer. The entry stays
// here. A Sheet takes it away in the commit of the close, and then the time of the note does not show.
it('gives the cursor back at the close of a layer that is in front itself', () => {
    const restore = vi.fn()
    const { rerender } = renderHook(
        ({ isOpen }) => {
            useLayerFocus({ isActive: isOpen, container: null, onRestoreFocus: restore })
            useFrontLayer(true, 'sheet')
        },
        { initialProps: { isOpen: true } }
    )
    rerender({ isOpen: false })
    vi.advanceTimersByTime(100)
    expect(restore).toHaveBeenCalledTimes(1)
})

it('gives the cursor back when a layer in front only goes before the frame', () => {
    const layer = openLayer()
    const over = openOver()
    layer.hook.rerender({ isActive: false })
    over.unmount()
    vi.advanceTimersByTime(100)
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
