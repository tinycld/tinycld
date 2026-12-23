// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { LOCAL_ORIGIN, useYUndoManager } from '@tinycld/core/client/lib/realtime/use-y-undo-manager'
import { afterEach, expect, test, vi } from 'vitest'
import * as Y from 'yjs'

vi.mock('one', () => ({ useFocusEffect: () => {} }))

afterEach(cleanup)

const render = (doc: Y.Doc | null) =>
    renderHook(
        (current: Y.Doc | null) =>
            // A new function on each render, as a caller writes it
            useYUndoManager(current, {
                scope: () => (current ? [current.getMap('cells')] : []),
            }),
        { initialProps: doc }
    )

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
})
