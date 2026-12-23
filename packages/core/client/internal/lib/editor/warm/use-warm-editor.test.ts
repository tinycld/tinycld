// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import type { RichEditorResult } from '@tinycld/core/client/internal/lib/editor/rich/handle'
import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../../../tests/element'
import { createBuiltEditorStore } from './built-editor'
import { createSurfaceOptions } from './surface-options'
import type { WarmEditorLease } from './types'
import { useWarmEditor } from './use-warm-editor'
import { createWarmEditorStore } from './warm-editor-store'

// The moments between two renders are the subject here, and a real editor passes them too fast
function createHost() {
    const store = createWarmEditorStore()
    store.setReady(true)
    const built = createBuiltEditorStore()
    const result = {} as RichEditorResult
    return {
        store,
        options: createSurfaceOptions(),
        built,
        result,
        declareNeed: vi.fn(),
        /** What the editor does one render after the holder changed. */
        build: () => built.set({ result, generation: store.generation(), isReady: true }),
    }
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
    act(host.build)
    expect(host.declareNeed).toHaveBeenCalledOnce()
    expect(leases.a).toMatchObject({ holder: 'a', ready: false, result: null })
    act(() => host.store.setReady(true))
    expect(leases.a.result).toBe(host.result)
})

test('the holder does not get the editor of the last holder', () => {
    render(surfaces({ id: 'a' }))
    act(host.build)
    act(() => leases.a.acquire())
    expect(leases.a.result).toBeNull()
    act(host.build)
    expect(leases.a.result).toBe(host.result)
})

test('one surface has the editor, and the old one hears of the change while it still has it', () => {
    render(surfaces({ id: 'a' }, { id: 'b' }))
    act(() => leases.a.acquire())
    act(host.build)
    expect([leases.a.result, leases.b.result]).toEqual([host.result, null])
    act(() => leases.b.acquire())
    act(host.build)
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

test('a second acquire of the holder does not start again', () => {
    render(surfaces({ id: 'a' }))
    act(() => leases.a.acquire({ initialContent: 'first' }))
    const { generation } = leases.a
    act(() => leases.a.acquire({ initialContent: 'second' }))
    expect(host.options.current().initialContent).toBe('first')
    expect(leases.a.generation).toBe(generation)
})

// The effect of a surface that starts open runs again for another `acquire`
test('`acquire` stays the same function while the editor and the options change', () => {
    const { rerender } = render(surfaces({ id: 'a' }))
    const { acquire, release } = leases.a
    act(() => acquire())
    act(host.build)
    rerender(surfaces({ id: 'a', options: { placeholder: 'new' } }))
    expect(leases.a.acquire).toBe(acquire)
    expect(leases.a.release).toBe(release)
})

test('a late event of the old holder does not reach the new one', () => {
    const [ofA, ofB] = [vi.fn(), vi.fn()]
    render(surfaces({ id: 'a', options: { onFocus: ofA } }, { id: 'b', options: { onFocus: ofB } }))
    act(() => leases.a.acquire())
    const { onFocus } = host.options.current()
    act(() => leases.b.acquire())
    onFocus?.()
    expect(ofA).toHaveBeenCalledOnce()
    expect(ofB).not.toHaveBeenCalled()
})

test('a surface without the editor does not change its options', () => {
    const { rerender } = render(surfaces({ id: 'a' }, { id: 'b' }))
    act(() => leases.a.acquire())
    rerender(surfaces({ id: 'a' }, { id: 'b', options: { placeholder: 'of b' } }))
    expect(host.options.current().placeholder).toBeUndefined()
})
