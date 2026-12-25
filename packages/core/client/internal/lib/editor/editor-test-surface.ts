import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, getConfig } from '@testing-library/react'
import type { LazyEditorHandle } from '@tinycld/core/client/components/editor/LazyEditor'
import {
    type LazyEditorProps,
    type LazyEditorSlots,
    useLazyEditor,
} from '@tinycld/core/client/components/editor/LazyEditor'
import type { Editor } from '@tiptap/core'
import { createElement, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { expect } from 'vitest'
import { untilPasses } from '../../../../../../tests/until-passes'
import { useDraft } from './warm/draft-store'
import { EditorSingletonProvider, useDraftStore } from './warm/editor-singleton'

/** What a test reads and drives of one surface. */
export interface Probe {
    handle: LazyEditorHandle | null
    slots: LazyEditorSlots | null
}

export const newProbe = (): Probe => ({ handle: null, slots: null })

export type SurfaceProps = Partial<LazyEditorProps> & { surfaceId: string; probe: Probe }

/** A surface with real parts: the shared editor, its lease and the rules of `useLazyEditor`. */
export function TestSurface({ probe, ...props }: SurfaceProps) {
    const { body, draftNotice, handle } = useLazyEditor({
        readView: createElement(Text, null, `read ${props.surfaceId}`),
        value: '',
        contentFormat: 'markdown',
        editorOptions: {},
        canEdit: true,
        onCommit: () => {},
        renderEditor: slots => {
            probe.slots = slots
            return createElement(slots.EditorComponent)
        },
        ...props,
    })
    probe.handle = handle
    return createElement(View, { testID: props.surfaceId }, body, draftNotice)
}

/** For `beforeAll`: the first load of the editor library can take longer than the wait of a test. */
export const loadEditor = () => import('./warm/BootedEditor')

const client = new QueryClient()

/** With the providers that the root of the app has. */
export const page = (...surfaces: ReactNode[]) =>
    createElement(
        QueryClientProvider,
        { client },
        createElement(EditorSingletonProvider, null, ...surfaces)
    )

export const surface = (props: SurfaceProps) =>
    createElement(TestSurface, { key: props.surfaceId, ...props })

const PRIVATE_USE_COUNT = 0x1900
/**
 * A text with no Markdown: the writer needs characters of the private use area that the text does not use, and it throws
 * without them.
 */
export const UNWRITABLE = Array.from({ length: PRIVATE_USE_COUNT }, (_, i) =>
    String.fromCharCode(0xe000 + i)
).join('')

/** A Markdown that is too complex for the editor. The spaces at its end must stay too. */
export const UNREADABLE_MARKDOWN = `${'>'.repeat(10_000)}a  \n`

/** A reply box: it keeps its text as a draft, and it never sends by itself. */
export function ReplyBox(props: SurfaceProps) {
    const drafts = useDraftStore()
    const draft = useDraft(props.surfaceId) ?? ''
    return createElement(TestSurface, {
        startOpen: true,
        stayOpenOnCommit: true,
        value: draft,
        onRelease: (text: string) => drafts?.stash(props.surfaceId, text),
        ...props,
        onCommit: (text: string) => {
            drafts?.clear(props.surfaceId)
            return props.onCommit?.(text)
        },
    })
}

/** Puts a text after the last character, as if the user typed it. */
export const typeAtEnd = (editor: Editor, text: string) =>
    act(() => {
        editor.commands.insertContentAt(editor.state.doc.content.size - 1, text)
    })

export const replaceText = (editor: Editor, text: string) =>
    act(() => {
        editor.commands.setContent(text === '' ? '' : `<p>${text}</p>`)
    })

/** The Tiptap editor on the page. Tiptap puts it on the element. */
export function liveEditor(root: ParentNode = document): Editor | null {
    const element = root.querySelector<HTMLElement & { editor?: Editor }>('.ProseMirror')
    return element?.editor ?? null
}

/**
 * As `waitFor` of Testing Library, with no limit in time (`untilPasses`). `asyncWrapper` says to React that these renders
 * do not come from `act`.
 */
export const eventually = <T>(check: () => T | Promise<T>): Promise<T> =>
    getConfig().asyncWrapper(() => untilPasses(check))

/** The editor of one surface, when it is there with the given text. */
export async function editorOf(surfaceId: string, text: string): Promise<Editor> {
    return eventually(() => {
        const surface = document.querySelector(`[data-testid="${surfaceId}"]`)
        const editor = surface && liveEditor(surface)
        if (!editor) throw new Error(`${surfaceId} has no editor`)
        expect(editor.getText()).toBe(text)
        return editor
    })
}
