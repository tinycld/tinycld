// @vitest-environment happy-dom
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { editorPages } from '@tinycld/core/client/internal/lib/editor/native-host/page-pool'
import { createElement } from 'react'
import { Platform } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as Y from 'yjs'
import { setOS } from '../../../../../../../tests/native-os'
import type { UseRichEditorOptions } from './options'
import { useNativeRichEditor } from './use-native-rich-editor'
import { startEditorPage } from './webview/page'

vi.mock('one', () => ({ One: { UI: { PortalHost: () => null } } }))
vi.mock('uniwind', () => ({
    useCSSVariable: (names: string | string[]) =>
        Array.isArray(names) ? names.map(name => `value of ${name}`) : `value of ${names}`,
}))

let page: ReturnType<typeof startEditorPage> | null

/** What `EditorPages.native.tsx` does with a web view, but the page runs here. */
function boot() {
    const pooled = editorPages.get()[0]
    if (!pooled) throw new Error('no page')
    const { source, boot } = pooled
    const root = document.createElement('div')
    root.id = 'page'
    document.getElementById('page')?.remove()
    document.body.append(root)
    const says = (message: object) => {
        const data = JSON.stringify(message)
        setTimeout(() => {
            act(() => editorPages.receive(source.key, boot, 'about:blank', data))
        }, 1)
    }
    const own = startEditorPage({ root, post: says, onError: vi.fn() })
    page = own
    editorPages.attach(source.key, boot, {
        postMessage: data => setTimeout(() => own.receive(data), 1),
        requestFocus: vi.fn(),
    })
    says({ type: 'editor-ready' })
}

// React renders at the end of each `act`, and the page answers to what an effect sent
async function pass(ms = 100) {
    for (let step = 0; step < 10; step++) await act(() => vi.advanceTimersByTimeAsync(ms / 10))
}
const textOfPage = () => document.querySelector('.ProseMirror')?.textContent

const OS = Platform.OS

beforeEach(() => {
    setOS('android')
    vi.useFakeTimers()
})
afterEach(() => {
    cleanup()
    page?.destroy()
    setOS(OS)
    vi.useRealTimers()
})

const mount = (initialProps: UseRichEditorOptions) =>
    renderHook((options: UseRichEditorOptions) => useNativeRichEditor(options), { initialProps })

test('the page gets the text, the theme and each change, and it is ready for its own surface', async () => {
    const first = { generation: 1, contentFormat: 'markdown', initialContent: '**one**' } as const
    const { result, rerender } = mount(first)
    expect(result.current.isReady).toBe(false)
    boot()
    await pass()
    expect(result.current.isReady).toBe(true)
    expect(textOfPage()).toBe('one')
    const { style } = document.documentElement
    expect(style.getPropertyValue('--editor-text-color')).toBe('value of --color-foreground')
    expect(style.getPropertyValue('--editor-background-color')).toBe('value of --color-background')

    rerender({ ...first, accessibilityLabel: 'Notes' })
    await pass()
    expect(document.querySelector('.ProseMirror')?.getAttribute('aria-label')).toBe('Notes')

    const before = result.current.editor
    rerender({ generation: 2, contentFormat: 'markdown', initialContent: 'two' })
    expect(result.current.isReady).toBe(false)
    expect(result.current.editor).not.toBe(before)
    await pass()
    expect(result.current.isReady).toBe(true)
    expect(textOfPage()).toBe('two')
})

test('the focus of the page comes to the surface, and Escape too', async () => {
    const calls = { onFocus: vi.fn(), onBlur: vi.fn(), onEscape: vi.fn(() => true) }
    const { result } = mount({ generation: 1, initialContent: 'a', ...calls })
    render(createElement(result.current.EditorComponent))
    boot()
    await pass()
    act(() => result.current.editor.focus('end'))
    await pass()
    expect(calls.onFocus).toHaveBeenCalledOnce()
    const editor = document.querySelector<HTMLElement>('.ProseMirror')
    editor?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    editor?.blur()
    await pass()
    expect(calls.onEscape).toHaveBeenCalledOnce()
    expect(calls.onBlur).toHaveBeenCalledOnce()
})

test('a command of the toolbar changes the text and the state', async () => {
    const { result } = mount({ generation: 1, contentFormat: 'markdown', initialContent: 'a' })
    boot()
    await pass()
    expect(result.current.toolbarState.isBulletListActive).toBe(false)
    act(() => result.current.commands.toggleBulletList())
    await pass()
    expect(result.current.toolbarState.isBulletListActive).toBe(true)
    const text = result.current.editor.getMarkdown()
    await pass()
    expect(await text).toBe('- a')
})

test('a shared document that comes later is another editor of the same surface', async () => {
    const { result, rerender } = mount({ generation: 1, initialContent: 'a' })
    boot()
    await pass()
    const document_ = new Y.Doc()
    const paragraph = new Y.XmlElement('paragraph')
    paragraph.insert(0, [new Y.XmlText('shared')])
    document_.getXmlFragment('note').insert(0, [paragraph])
    const collab = { document: document_, field: 'note' }
    rerender({ generation: 1, initialContent: 'a', collab })
    await pass()
    expect(result.current.isReady).toBe(true)
    expect(textOfPage()).toBe('shared')
})

test('a page that stops is not ready until it has the last text again', async () => {
    const { result } = mount({ generation: 1, contentFormat: 'markdown', initialContent: 'one' })
    boot()
    await pass()
    act(() => result.current.commands.toggleBulletList())
    await pass(400)
    const [pooled] = editorPages.get()
    page?.destroy()
    act(() => editorPages.lose(pooled?.source.key ?? '', pooled?.boot ?? 0))
    expect(result.current.isReady).toBe(false)
    boot()
    await pass()
    expect(result.current.isReady).toBe(true)
    const text = result.current.editor.getMarkdown()
    await pass()
    expect(await text).toBe('- one')
})
