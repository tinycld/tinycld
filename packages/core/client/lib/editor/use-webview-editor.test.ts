// @vitest-environment happy-dom
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { CaretScrollContext } from '@tinycld/core/client/internal/lib/editor/native-host/caret-scroll'
import { focusInput } from '@tinycld/core/client/internal/lib/editor/native-host/focus-input'
import { editorPages } from '@tinycld/core/client/internal/lib/editor/native-host/page-pool'
import {
    isEditorFocused,
    resetEditorFocusState,
} from '@tinycld/core/client/internal/lib/shortcuts/editor-focus-state'
import { createElement, useLayoutEffect } from 'react'
import { AppState, type AppStateStatus, Keyboard, Platform, TextInput } from 'react-native'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { setOS } from '../../../../../tests/native-os'
import type { EditorMessage } from './message-bus/types'
import type { EditorCommands } from './types'
import { useWebViewEditor } from './use-webview-editor'

vi.mock('one', () => ({ One: { UI: { PortalHost: () => null } } }))

const view = { postMessage: vi.fn<(data: string) => void>(), requestFocus: vi.fn() }
let tellAppState: (state: AppStateStatus) => void = () => {}
const OS = Platform.OS

beforeEach(() => {
    setOS('android')
    vi.useFakeTimers()
    vi.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
        tellAppState = listener
        return { remove: () => {} }
    })
    view.postMessage.mockReset()
    view.requestFocus.mockReset()
    resetEditorFocusState()
})
afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    setOS(OS)
    vi.useRealTimers()
})

const posted = (): EditorMessage[] => view.postMessage.mock.calls.map(([data]) => JSON.parse(data))
const inits = () =>
    posted()
        .filter(({ type }) => type === 'init')
        .map(({ payload }) => payload)

const pageOf = (key: string) => {
    const page = editorPages.get().find(({ source }) => source.key === key)
    if (!page) throw new Error('no page')
    return page
}

function mount(more: Partial<Parameters<typeof useWebViewEditor>[0]> = {}) {
    const key = more.instanceKey ?? 'page-1'
    const initialProps: { generation: number; editable?: boolean } = { generation: 1 }
    const hook = renderHook(
        (props: typeof initialProps) =>
            useWebViewEditor({
                editorHtml: '<html></html>',
                initPayload: () => ({ text: props.generation }),
                instanceKey: key,
                ...more,
                generation: props.generation,
                editable: props.editable ?? true,
            }),
        { initialProps }
    )
    const says = (message: unknown) =>
        act(() => {
            const data = JSON.stringify(message)
            editorPages.receive(key, pageOf(key).boot, 'about:blank', data)
        })
    const start = () => {
        editorPages.attach(key, pageOf(key).boot, view)
        says({ type: 'editor-ready' })
    }
    const show = () => render(createElement(hook.result.current.EditorComponent))
    return { hook, says, start, show, key }
}

test('the page gets the init when it is ready, for each generation, and when it starts again', () => {
    const onPageLost = vi.fn()
    const { hook, says, start, key } = mount({ onPageLost })
    expect(posted()).toEqual([])
    start()
    hook.rerender({ generation: 1 })
    expect(inits()).toEqual([{ text: 1 }])
    hook.rerender({ generation: 2 })
    expect(inits()).toEqual([{ text: 1 }, { text: 2 }])
    expect(onPageLost).not.toHaveBeenCalled()

    act(() => editorPages.lose(key, pageOf(key).boot))
    expect(onPageLost).toHaveBeenCalledOnce()
    start()
    expect(inits()).toEqual([{ text: 1 }, { text: 2 }, { text: 2 }])
    expect(hook.result.current.pageEpoch).toBe(2)

    // It loaded again, and nobody said that it stopped
    says({ type: 'editor-ready' })
    expect(onPageLost).toHaveBeenCalledTimes(2)
    expect(inits()).toHaveLength(4)
})

test('a page that starts again gets the init only when it is ready, and then the one of now', () => {
    const { hook, start, key } = mount()
    start()
    act(() => editorPages.lose(key, pageOf(key).boot))
    editorPages.attach(key, pageOf(key).boot, view)
    hook.rerender({ generation: 2 })
    expect(inits()).toEqual([{ text: 1 }])
    start()
    expect(inits()).toEqual([{ text: 1 }, { text: 2 }])
})

test('the state and the focus come from the page of this generation', () => {
    const onFocusChange = vi.fn()
    const { hook, says, start } = mount({ onFocusChange })
    start()
    const state = (generation: number, more: object) =>
        says({ type: 'stateUpdate', payload: { isReady: true, generation, ...more } })
    state(1, { isBoldActive: true, isFocused: true })
    state(1, { isBoldActive: true, isFocused: true })
    expect(hook.result.current.toolbarState.isBoldActive).toBe(true)
    expect(hook.result.current.isReady).toBe(true)
    expect(onFocusChange.mock.calls).toEqual([[true]])
    expect(isEditorFocused()).toBe(true)

    // The next surface must not hear about the focus of the last one
    hook.rerender({ generation: 2 })
    expect(hook.result.current.isReady).toBe(false)
    expect(isEditorFocused()).toBe(false)
    state(1, { isBoldActive: true, isFocused: false })
    expect(hook.result.current.toolbarState.isBoldActive).toBe(false)
    expect(onFocusChange).toHaveBeenCalledOnce()
    state(2, { isFocused: true })
    expect(onFocusChange).toHaveBeenCalledTimes(2)

    hook.unmount()
    expect(isEditorFocused()).toBe(false)
})

test('a page that stops has no focus any more', () => {
    const onFocusChange = vi.fn()
    const { says, start, key } = mount({ onFocusChange })
    start()
    says({ type: 'stateUpdate', payload: { isFocused: true } })
    act(() => editorPages.lose(key, pageOf(key).boot))
    expect(onFocusChange.mock.calls).toEqual([[true], [false]])
    expect(isEditorFocused()).toBe(false)
})

test('the focus goes to the web view and to the page, when the page has a place', () => {
    const { hook, start, show } = mount()
    start()
    act(() => hook.result.current.editor.focus())
    vi.advanceTimersByTime(1000)
    expect(view.requestFocus).not.toHaveBeenCalled()
    show()
    vi.advanceTimersByTime(1000)
    expect(view.requestFocus).toHaveBeenCalledOnce()
    expect(posted().at(-1)).toEqual({ namespace: 'app', type: 'focus', payload: 'end' })
})

test('what the user typed before the page had the focus goes to the page after the focus', () => {
    const { hook, start, show } = mount()
    start()
    show()
    act(() => hook.result.current.editor.focus())
    focusInput.noteFocus(true)
    focusInput.noteText('he')
    vi.advanceTimersByTime(1000)
    act(() => focusInput.noteFocus(false))
    expect(posted().slice(-2)).toEqual([
        { namespace: 'app', type: 'focus', payload: 'end' },
        { namespace: 'app', type: 'typed', payload: 'he' },
    ])
})

test('the focus goes to the page again when the web view gets its place late', () => {
    const { hook, start, show, key } = mount()
    start()
    show()
    act(() => hook.result.current.editor.focus())
    vi.advanceTimersByTime(1000)
    expect(view.requestFocus).toHaveBeenCalledOnce()
    editorPages.noteLayout(key)
    vi.advanceTimersByTime(1000)
    expect(view.requestFocus).toHaveBeenCalledTimes(2)
    expect(posted().at(-1)).toEqual({ namespace: 'app', type: 'focus', payload: 'keep' })
})

test('a second focus of an open edit is no new edit for the keyboard, and the next record is one', () => {
    const { hook, start, show, says } = mount()
    start()
    show()
    vi.advanceTimersByTime(1000)
    const focus = () => act(() => hook.result.current.editor.focus())
    focus()
    says({ type: 'stateUpdate', payload: { generation: 1, isFocused: true } })
    focus()
    hook.rerender({ generation: 2 })
    focus()
    expect(view.requestFocus.mock.calls).toEqual([[true], [false], [true]])
})

test('a page that keeps its focus for the next record did not have the first focus of that edit yet', () => {
    const { hook, start, show, says } = mount()
    start()
    show()
    vi.advanceTimersByTime(1000)
    const focus = () => act(() => hook.result.current.editor.focus())
    focus()
    says({ type: 'stateUpdate', payload: { generation: 1, isFocused: true } })
    hook.rerender({ generation: 2 })
    // The page takes its focus again by itself, before the edit asks for it
    says({ type: 'stateUpdate', payload: { generation: 2, isFocused: true } })
    focus()
    // The page has nothing new to say, and the user can be typing
    focus()
    expect(view.requestFocus.mock.calls).toEqual([[true], [true], [false]])
})

test('a value from a dialog gives the focus back to the text', () => {
    const { hook, start, show } = mount()
    start()
    show()
    vi.advanceTimersByTime(1000)
    const { commands } = hook.result.current
    act(() => commands.setLink('https://example.com'))
    expect(view.requestFocus).toHaveBeenCalledOnce()
    expect(posted().slice(-2)).toEqual([
        { namespace: 'format', type: 'set-link', payload: 'https://example.com' },
        { namespace: 'app', type: 'focus', payload: 'keep' },
    ])
})

test('a value from a dialog opens the keyboard again when an input had the focus', () => {
    const focused = vi.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(undefined)
    const { hook, start, show, says } = mount()
    start()
    show()
    vi.advanceTimersByTime(1000)
    act(() => hook.result.current.editor.focus())
    says({ type: 'stateUpdate', payload: { generation: 1, isFocused: true } })
    const { commands } = hook.result.current
    act(() => commands.setLink('https://example.com'))
    const field: ReturnType<typeof TextInput.State.currentlyFocusedInput> = Object.create(null)
    focused.mockReturnValue(field)
    act(() => commands.removeLink())
    expect(view.requestFocus.mock.calls).toEqual([[true], [false], [true]])
})

type Field = NonNullable<ReturnType<typeof TextInput.State.currentlyFocusedInput>>
const newField = (): Field => Object.create(null)

/** An open edit whose focus went to the hidden input of a menu. The device has not enabled the input of the editor yet. */
function editBehindMenu() {
    const all = mount()
    all.start()
    all.show()
    vi.advanceTimersByTime(1000)
    act(() => all.hook.result.current.editor.focus())
    const saysFocus = (isFocused: boolean) =>
        all.says({ type: 'stateUpdate', payload: { generation: 1, isFocused } })
    saysFocus(true)
    let field: Field | null = newField()
    vi.spyOn(TextInput.State, 'currentlyFocusedInput').mockImplementation(() => field ?? undefined)
    const endLook = focusInput.lookAtOthers(() => field)
    saysFocus(false)
    focusInput.note({ isWanted: false, isReady: true })
    onTestFinished(() => {
        endLook()
        focusInput.note(null)
    })
    view.requestFocus.mockReset()
    view.postMessage.mockReset()
    return {
        ...all,
        saysFocus,
        commands: all.hook.result.current.commands,
        touch: (next: Field | null) => {
            field = next
        },
        enableInput: () => act(() => focusInput.note({ isWanted: true, isReady: true })),
    }
}

test.each<[string, (commands: EditorCommands) => void]>([
    ['Bold', commands => commands.toggleBold()],
    ['Undo', commands => commands.undo()],
    ['a color', commands => commands.setTextColor?.('#000000')],
])('%s in a menu gives the focus back to the text, after the command', (_name, run) => {
    const { commands, touch, enableInput } = editBehindMenu()
    act(() => run(commands))
    // The menu closes
    touch(null)
    enableInput()
    expect(view.requestFocus.mock.calls).toEqual([[true]])
    expect(posted()).toEqual([
        expect.objectContaining({ namespace: 'format' }),
        { namespace: 'app', type: 'focus', payload: 'keep' },
    ])
})

test('a command does not take the focus from an input that the user went to after the menu', () => {
    const { commands, touch, enableInput } = editBehindMenu()
    act(() => commands.toggleBold())
    expect(focusInput.isWanted()).toBe(true)
    touch(newField())
    enableInput()
    expect(view.requestFocus).not.toHaveBeenCalled()
    expect(focusInput.isWanted()).toBe(false)
})

test.each<[string, (commands: EditorCommands) => void]>([
    ['Bold', commands => commands.toggleBold()],
    ['a link', commands => commands.setLink('https://example.com')],
])('%s after the end of the edit asks for no focus', (_name, run) => {
    const { hook, commands, enableInput } = editBehindMenu()
    hook.rerender({ generation: 1, editable: false })
    act(() => run(commands))
    enableInput()
    expect(view.requestFocus).not.toHaveBeenCalled()
    expect(focusInput.isWanted()).toBe(false)
})

test('an edit that ends before the page got the focus of a command does not get it later', () => {
    const { hook, commands, enableInput } = editBehindMenu()
    act(() => commands.toggleBold())
    hook.rerender({ generation: 1, editable: false })
    // For another editor
    enableInput()
    expect(view.requestFocus).not.toHaveBeenCalled()
})

test('a command does not change the focus of a page that has it, or that waits for it', () => {
    const { hook, start, show, says } = mount()
    start()
    const { commands, editor } = hook.result.current
    act(() => editor.focus('start'))
    act(() => commands.toggleBold())
    show()
    vi.advanceTimersByTime(1000)
    expect(posted().at(-1)).toEqual({ namespace: 'app', type: 'focus', payload: 'start' })
    says({ type: 'stateUpdate', payload: { generation: 1, isFocused: true } })
    act(() => commands.toggleItalic())
    expect(view.requestFocus).toHaveBeenCalledOnce()
})

test('the view around a growing editor scrolls to the caret, until the page loses the focus', () => {
    const reveal = vi.fn(async () => {})
    const { hook, says, start } = mount({ scrollEnabled: false })
    start()
    const editor = createElement(hook.result.current.EditorComponent)
    const page = (scroll: { reveal: typeof reveal }) =>
        createElement(CaretScrollContext.Provider, { value: scroll }, editor)
    const place = render(page({ reveal }))
    says({ type: 'stateUpdate', payload: { generation: 1, isFocused: true } })
    says({ namespace: 'ui', type: 'caret', payload: { top: 10, bottom: 30 } })
    expect(reveal.mock.calls).toEqual([[{ top: 10, bottom: 30 }, expect.any(Function)]])
    // The keyboard has another height
    place.rerender(page({ reveal }))
    expect(reveal).toHaveBeenCalledTimes(2)
    says({ type: 'stateUpdate', payload: { generation: 1, isFocused: false } })
    place.rerender(page({ reveal }))
    says({ namespace: 'ui', type: 'caret', payload: { top: 'high' } })
    expect(reveal).toHaveBeenCalledTimes(2)
})

test('the page ends with the hook, and not with its place on the screen', () => {
    const { hook, start, show, key } = mount()
    start()
    const { boot } = pageOf(key)
    const place = show()
    place.unmount()
    show()
    expect(pageOf(key).boot).toBe(boot)
    expect(inits()).toHaveLength(1)
    hook.unmount()
    expect(editorPages.get()).toEqual([])
})

test('the hidden input is wanted for the focus of an edit, and not for an open edit with no focus', () => {
    const { hook, start, show, says } = mount()
    start()
    show()
    vi.advanceTimersByTime(1000)
    expect(focusInput.isWanted()).toBe(false)
    act(() => hook.result.current.editor.focus())
    says({ type: 'stateUpdate', payload: { generation: 1, isFocused: true } })
    expect(focusInput.isWanted()).toBe(true)
    says({ type: 'stateUpdate', payload: { generation: 1, isFocused: false } })
    vi.advanceTimersByTime(1000)
    expect(focusInput.isWanted()).toBe(false)
    says({ type: 'stateUpdate', payload: { generation: 1, isFocused: true } })
    hook.rerender({ generation: 2, editable: false })
    expect(focusInput.isWanted()).toBe(false)
    hook.rerender({ generation: 3 })
    says({ type: 'stateUpdate', payload: { generation: 3, isFocused: true } })
    expect(focusInput.isWanted()).toBe(true)
    hook.unmount()
    expect(focusInput.isWanted()).toBe(false)
})

test.each([
    ['the page is lost', (key: string) => editorPages.lose(key, pageOf(key).boot)],
    ['the app goes to the background', () => tellAppState('background')],
])('the hidden input does not wait for the next edit when %s', (_name, end) => {
    const { hook, start, show, says, key } = mount()
    start()
    show()
    says({ type: 'stateUpdate', payload: { generation: 1, isFocused: true } })
    hook.rerender({ generation: 2 })
    vi.advanceTimersByTime(60_000)
    expect(focusInput.isWanted()).toBe(true)
    act(() => end(key))
    expect(focusInput.isWanted()).toBe(false)
})

// The page can say that it lost the focus as soon as React moved its web view
test('the new place of a page counts before the page says that it lost the focus', () => {
    const { hook, start, says, key } = mount()
    start()
    const lost = JSON.stringify({
        type: 'stateUpdate',
        payload: { generation: 1, isFocused: false },
    })
    function Screen({ place }: { place: string }) {
        useLayoutEffect(() => {
            if (place === 'b') editorPages.receive(key, pageOf(key).boot, 'about:blank', lost)
        }, [place])
        return createElement(hook.result.current.EditorComponent, { key: place })
    }
    const screen = render(createElement(Screen, { place: 'a' }))
    vi.advanceTimersByTime(1000)
    says({ type: 'stateUpdate', payload: { generation: 1, isFocused: true } })
    const heard = vi.fn()
    const stop = focusInput.subscribe(() => heard(focusInput.isWanted()))
    screen.rerender(createElement(Screen, { place: 'b' }))
    stop()
    expect(heard).not.toHaveBeenCalled()
    expect(focusInput.isWanted()).toBe(true)
})

test('the right to write goes to the page', () => {
    const { hook, start } = mount()
    start()
    hook.rerender({ generation: 1, editable: false })
    expect(posted().at(-1)).toEqual({
        namespace: 'format',
        type: 'set-editable',
        payload: false,
    })
})

test('an input that lost the focus to a tap on the page gets it back when the page says so', () => {
    const { says, start, key } = mount({ editable: false })
    start()
    const field: Field = Object.assign(Object.create(null), { isConnected: true })
    const focused = vi.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(field)
    const focus = vi.spyOn(TextInput.State, 'focusTextInput').mockImplementation(() => {})
    vi.spyOn(Keyboard, 'isVisible').mockReturnValue(true)
    pageOf(key).source.onTouch?.()
    focused.mockReturnValue(undefined)
    expect(focus).not.toHaveBeenCalled()
    says({ namespace: 'ui', type: 'focus-taken', payload: null })
    expect(focus.mock.calls).toEqual([[field]])
})

test('each message goes to its function, and another shape goes nowhere', () => {
    const calls = {
        onScroll: vi.fn(),
        onUiMessage: vi.fn(),
        onCommentMessage: vi.fn(),
        onFindReplaceMessage: vi.fn(),
        onSuggestionMessage: vi.fn(),
        onMessage: vi.fn(),
    }
    const { says, start } = mount(calls)
    start()
    says({ namespace: 'ui', type: 'document-scroll', payload: null })
    says({ namespace: 'ui', type: 'content-height', payload: { height: 'high' } })
    says({ namespace: 'ui', type: 'show-popover', payload: null })
    says({ namespace: 'comment', type: 'tap', payload: null })
    says({ namespace: 'find-replace', type: 'state-update', payload: null })
    says({ kind: 'suggestion.changed', payload: 1 })
    says({ kind: 'other', payload: 1 })
    says({ namespace: 'app', type: 'key', payload: null })
    says({ namespace: 'nobody', type: 'key', payload: null })
    says('text')
    for (const call of Object.values(calls)) expect(call).toHaveBeenCalledOnce()
    expect(calls.onSuggestionMessage).toHaveBeenCalledWith('suggestion.changed', 1)
})
