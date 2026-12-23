// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { LOCAL_ORIGIN, useYUndoManager } from '@tinycld/core/client/lib/realtime/use-y-undo-manager'
import { helpGroups } from '@tinycld/core/client/lib/shortcuts/help-list'
import { createMatcher } from '@tinycld/core/client/lib/shortcuts/matcher'
import { useShortcutRegistry } from '@tinycld/core/client/lib/shortcuts/registry'
import { createElement, type ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import * as Y from 'yjs'
import { ScreenFocus } from '../../../../../tests/focus-effect'

vi.mock('one', () => import('../../../../../tests/focus-effect'))

afterEach(cleanup)

interface Props {
    doc: Y.Doc | null
    isFocused?: boolean
    captureTimeoutMs?: number
}

const render = (initial: Y.Doc | null, props: Omit<Props, 'doc'> = {}) => {
    const focus = { current: props.isFocused ?? true }
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(ScreenFocus.Provider, { value: focus.current }, children)
    const hook = renderHook(
        ({ doc, captureTimeoutMs }: Props) =>
            // A new function on each render, as a caller writes it
            useYUndoManager(doc, {
                scope: () => (doc ? [doc.getMap('cells')] : []),
                captureTimeoutMs,
            }),
        { initialProps: { doc: initial, ...props }, wrapper }
    )
    return {
        ...hook,
        rerender: (doc: Y.Doc | null, next: Omit<Props, 'doc'> = {}) => {
            focus.current = next.isFocused ?? focus.current
            hook.rerender({ doc, ...props, ...next })
        },
    }
}

const pressUndo = () => {
    let isTaken = false
    act(() => {
        isTaken = createMatcher().feedAtom('$mod+z', { inInput: false })
    })
    return isTaken
}

const written = () => {
    const doc = new Y.Doc()
    const hook = render(doc)
    write(doc, 'mine', LOCAL_ORIGIN)
    return { doc, ...hook }
}

const read = (doc: Y.Doc) => doc.getMap('cells').get('a1')

const write = (doc: Y.Doc, value: string, origin: unknown) =>
    act(() => doc.transact(() => doc.getMap('cells').set('a1', value), origin))

test('makes an undo step only for a change with LOCAL_ORIGIN', () => {
    const doc = new Y.Doc()
    const { result } = render(doc)

    write(doc, 'peer', 'remote')
    write(doc, 'none', null)
    expect(result.current.canUndo).toBe(false)

    write(doc, 'mine', LOCAL_ORIGIN)
    expect(result.current.canUndo).toBe(true)

    act(() => result.current.undo())
    expect(doc.getMap('cells').get('a1')).toBe('none')
    expect(result.current).toMatchObject({ canUndo: false, canRedo: true })

    act(() => result.current.redo())
    expect(doc.getMap('cells').get('a1')).toBe('mine')
})

test('keeps the stack and the callbacks across renders', () => {
    const doc = new Y.Doc()
    const { result, rerender } = render(doc)
    write(doc, 'mine', LOCAL_ORIGIN)
    const { undo, redo } = result.current

    rerender(doc)
    expect(result.current.canUndo).toBe(true)
    expect(result.current.undo).toBe(undo)
    expect(result.current.redo).toBe(redo)
})

test('starts an empty stack for a new document', () => {
    const first = new Y.Doc()
    const second = new Y.Doc()
    const { result, rerender } = render(first)
    write(first, 'first', LOCAL_ORIGIN)

    rerender(second)
    expect(result.current).toMatchObject({ canUndo: false, canRedo: false })

    act(() => result.current.undo())
    expect(first.getMap('cells').get('a1')).toBe('first')

    write(second, 'second', LOCAL_ORIGIN)
    expect(result.current.canUndo).toBe(true)
})

test('does nothing with no document', () => {
    const { result } = render(null)
    act(() => result.current.undo())
    expect(result.current).toMatchObject({ canUndo: false, canRedo: false })
    expect(pressUndo()).toBe(false)
})

test('keeps the stack when the capture time changes, and uses the new time', () => {
    const doc = new Y.Doc()
    const { result, rerender } = render(doc, { captureTimeoutMs: 60_000 })
    write(doc, 'one', LOCAL_ORIGIN)
    write(doc, 'two', LOCAL_ORIGIN)

    rerender(doc, { captureTimeoutMs: 0 })
    write(doc, 'three', LOCAL_ORIGIN)

    act(() => result.current.undo())
    expect(read(doc)).toBe('two')
    act(() => result.current.undo())
    expect(read(doc)).toBeUndefined()
})

test('keeps the key of a hook when another one unmounts', () => {
    const below = written()
    const above = written()
    above.unmount()

    expect(pressUndo()).toBe(true)
    expect(read(below.doc)).toBeUndefined()
})

test('gives the key to the screen with the focus', () => {
    const below = written()
    const above = written()
    below.rerender(below.doc, { isFocused: false })

    expect(pressUndo()).toBe(true)
    expect(read(above.doc)).toBeUndefined()
    expect(read(below.doc)).toBe('mine')

    // With an empty stack the key stays with this document
    expect(pressUndo()).toBe(true)
    expect(read(below.doc)).toBe('mine')

    above.rerender(above.doc, { isFocused: false })
    below.rerender(below.doc, { isFocused: true })
    expect(pressUndo()).toBe(true)
    expect(read(below.doc)).toBeUndefined()
})

test('does not take the key from a document for a hook with no document', () => {
    render(null)
    const live = written()

    expect(pressUndo()).toBe(true)
    expect(read(live.doc)).toBeUndefined()
})

test('gives the key to the first of two documents on one screen', () => {
    const first = written()
    const second = written()

    expect(pressUndo()).toBe(true)
    expect(read(first.doc)).toBeUndefined()
    expect(read(second.doc)).toBe('mine')
})

test('lists each key of undo one time in the help, for two documents', () => {
    written()
    written()

    const listed = helpGroups(useShortcutRegistry.getState().shortcuts, null).Edit
    expect(listed.map(shortcut => shortcut.description)).toEqual([
        'Redo',
        'Redo (Windows alt)',
        'Undo',
    ])
})
