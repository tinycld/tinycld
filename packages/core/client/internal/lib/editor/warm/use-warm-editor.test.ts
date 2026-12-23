// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
import type { EditorResult } from '@tinycld/core/client/lib/editor/types'
import { createWarmEditorStore } from '@tinycld/core/client/lib/editor/warm/warm-editor-store'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../../../tests/element'
import { createSurfaceOptions } from './surface-options'
import type { WarmEditorLease } from './types'
import { useWarmEditor } from './use-warm-editor'

// The moments between two renders are the subject here, and a real editor passes them too fast
function createHost() {
    const store = createWarmEditorStore()
    store.setReady(true)
    const host = {
        store,
        options: createSurfaceOptions(),
        result: {} as EditorResult,
        declareNeed: vi.fn(),
        isLate: false,
        get resultGeneration() {
            return host.isLate ? store.generation() - 1 : store.generation()
        },
    }
    return host
}

let host = createHost()

vi.mock('./editor-singleton', () => ({ useEditorSingleton: () => host }))

const leases: Record<string, WarmEditorLease> = {}
const onLeave = vi.fn()

interface SurfaceProps {
    id: string
    options?: UseRichEditorOptions
}

function Surface({ id, options = {} }: SurfaceProps) {
    leases[id] = useWarmEditor(id, options, reason => onLeave(id, reason, host.store.holder()))
    return null
}

const surfaces = (...all: SurfaceProps[]) =>
    h(
        'div',
        null,
        all.map(props => h(Surface, { key: props.id, ...props }))
    )

beforeEach(() => {
    host = createHost()
    onLeave.mockClear()
})
afterEach(cleanup)

test('the holder waits until the editor is loaded', () => {
    host.store.setReady(false)
    render(surfaces({ id: 'a' }))
    act(() => leases.a.acquire())
    expect(host.declareNeed).toHaveBeenCalledOnce()
    expect(leases.a).toMatchObject({ holder: 'a', ready: false, result: null })
    act(() => host.store.setReady(true))
    expect(leases.a.result).toBe(host.result)
})

test('the holder does not get the editor of the last holder', () => {
    const { rerender } = render(surfaces({ id: 'a' }))
    host.isLate = true
    act(() => leases.a.acquire())
    expect(leases.a.result).toBeNull()
    host.isLate = false
    rerender(surfaces({ id: 'a' }))
    expect(leases.a.result).toBe(host.result)
})

test('one surface has the editor, and the old one hears of the change while it still has it', () => {
    render(surfaces({ id: 'a' }, { id: 'b' }))
    act(() => leases.a.acquire())
    expect([leases.a.result, leases.b.result]).toEqual([host.result, null])
    act(() => leases.b.acquire())
    expect([leases.a.result, leases.b.result]).toEqual([null, host.result])
    expect(onLeave.mock.calls).toEqual([['a', 'displaced', 'a']])
})

test('a surface that goes away gives the editor back, and only its own', () => {
    const { rerender } = render(surfaces({ id: 'a' }, { id: 'b' }))
    act(() => leases.a.acquire())
    act(() => leases.b.acquire())
    onLeave.mockClear()
    rerender(surfaces({ id: 'b' }))
    expect(host.store.holder()).toBe('b')
    rerender(surfaces())
    expect(host.store.holder()).toBeNull()
    expect(onLeave.mock.calls).toEqual([['b', 'unmounted', 'b']])
})

test('a release of the surface itself is no loss', () => {
    render(surfaces({ id: 'a' }))
    act(() => leases.a.acquire())
    act(() => leases.a.release())
    expect(host.store.holder()).toBeNull()
    expect(onLeave).not.toHaveBeenCalled()
})

test('the editor gets the options of each render, and the text of the start', () => {
    const listener = vi.fn()
    host.options.subscribe(listener)
    const first = vi.fn()
    const second = vi.fn()
    const onFocus = (callback: () => void) => () => callback()
    const { rerender } = render(
        surfaces({ id: 'a', options: { initialContent: 'one', onFocus: onFocus(first) } })
    )
    act(() => leases.a.acquire({ initialContent: 'kept', contentFormat: 'html' }))

    // New callbacks at each render are no reason to render the editor
    rerender(surfaces({ id: 'a', options: { initialContent: 'two', onFocus: onFocus(second) } }))
    expect(listener).not.toHaveBeenCalled()
    host.options.current().onFocus?.()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledOnce()

    rerender(surfaces({ id: 'a', options: { initialContent: 'two', editable: false } }))
    expect(listener).toHaveBeenCalledOnce()
    expect(host.options.current()).toMatchObject({ initialContent: 'kept', editable: false })
})

test('a surface without the editor does not change its options', () => {
    const { rerender } = render(surfaces({ id: 'a' }, { id: 'b' }))
    act(() => leases.a.acquire())
    rerender(surfaces({ id: 'a' }, { id: 'b', options: { placeholder: 'of b' } }))
    expect(host.options.current().placeholder).toBeUndefined()
})
