// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import {
    editorOf,
    eventually,
    liveEditor,
    loadEditor,
    newProbe,
    page,
    surface,
    typeAtEnd,
} from '@tinycld/core/client/internal/lib/editor/editor-test-surface'
import type { TriggerState } from '@tinycld/core/client/lib/editor/rich/triggers'
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'

beforeAll(loadEditor)

afterEach(async () => {
    cleanup()
    await act(async () => {})
})

describe('the keyboard and a screen reader', () => {
    test('read the text outside the button that edits it', async () => {
        const a = newProbe()
        render(
            page(
                surface({ surfaceId: 'note:a', probe: a, value: 'one', accessibilityLabel: 'Note' })
            )
        )
        const button = screen.getByRole('button', { name: 'Edit: Note' })
        expect(screen.getByText('read note:a').closest('[role="button"]')).toBeNull()
        await act(async () => button.click())
        await editorOf('note:a', 'one')
        const textbox = screen.getByRole('textbox', { name: 'Note' })
        expect(textbox.getAttribute('aria-multiline')).toBe('true')
    })

    const press = (key: string) =>
        act(async () => {
            liveEditor()?.view.dom.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
            )
        })

    test('Escape drops the edit, but first it closes the list of a trigger', async () => {
        const a = newProbe()
        const save = vi.fn()
        const cancel = vi.fn()
        const isListOpen = vi.fn()
        const editorOptions = {
            triggers: [
                {
                    id: 'people',
                    char: '@',
                    allItems: [{ id: 'u1', label: 'Ada' }],
                    insertTemplate: '{label}',
                    onStateChange: (state: TriggerState) => isListOpen(state.isOpen),
                },
            ],
        }
        render(
            page(
                surface({
                    surfaceId: 'note:a',
                    probe: a,
                    value: 'one',
                    editorOptions,
                    onCommit: save,
                    onCancel: cancel,
                })
            )
        )
        act(() => a.handle?.edit())
        typeAtEnd(await editorOf('note:a', 'one'), ' @')
        await eventually(() => expect(isListOpen).toHaveBeenLastCalledWith(true))
        await press('Escape')
        expect(isListOpen).toHaveBeenLastCalledWith(false)
        expect(cancel).not.toHaveBeenCalled()
        await press('Escape')
        expect(cancel).toHaveBeenCalledOnce()
        expect(save).not.toHaveBeenCalled()
        expect(a.handle?.isEditing()).toBe(false)
    })

    test('the caller can take the Escape key itself', async () => {
        const a = newProbe()
        const onEscape = vi.fn(() => true)
        render(
            page(
                surface({
                    surfaceId: 'note:a',
                    probe: a,
                    value: 'one',
                    editorOptions: { onEscape },
                })
            )
        )
        act(() => a.handle?.edit())
        await editorOf('note:a', 'one')
        await press('Escape')
        expect(onEscape).toHaveBeenCalledOnce()
        expect(a.handle?.isEditing()).toBe(true)
    })
})

test('a key press renders only the surface that has the editor', async () => {
    const a = newProbe()
    const renderB = vi.fn(() => null)
    render(
        page(
            surface({ surfaceId: 'note:a', probe: a, value: 'one' }),
            surface({ surfaceId: 'note:b', probe: newProbe(), renderHeader: renderB })
        )
    )
    act(() => a.handle?.edit())
    const editor = await editorOf('note:a', 'one')
    await act(async () => {})
    renderB.mockClear()
    typeAtEnd(editor, ' more')
    await act(async () => {})
    expect(a.slots?.toolbarState.isEmpty).toBe(false)
    expect(renderB).not.toHaveBeenCalled()
})
