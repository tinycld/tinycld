import { editorHtml } from '@tinycld/core/client/internal/editor-page/page.generated'
import { followLink } from '@tinycld/core/client/internal/lib/editor/native-host/open-link'
import { registerEditorOverlay } from '@tinycld/core/client/internal/lib/editor/overlay/editor-overlay-registry'
import { publishUiMessage } from '@tinycld/core/client/internal/lib/editor/overlay/ui-message-bus'
import { tellNotAdded } from '@tinycld/core/client/internal/lib/file-drop/drop-messages'
import { currentDb } from '@tinycld/core/client/lib/data'
import { UI_POPOVER_DISMISS_ON_SCROLL } from '@tinycld/core/client/lib/editor/message-bus/popover-protocol'
import { makeMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import type { EditorCommands } from '@tinycld/core/client/lib/editor/types'
import { useWebViewEditor } from '@tinycld/core/client/lib/editor/use-webview-editor'
import { filesOf } from '@tinycld/core/client/lib/upload-file'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { editorScaleVars } from '@tinycld/core/shared/lib/editor/rich/editor-scale'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useCSSVariable } from 'uniwind'
import { EDITOR_COLORS } from './editor-colors'
import type { RichEditorResult } from './handle'
import { useLinkShortcutListeners } from './link-shortcut-listeners'
import type { UseRichEditorOptions } from './options'
import { createRichPageHost, type PageKey } from './rich-page-host'
import { richToolbarStateOf } from './toolbar-state'
import type { PageConfig } from './webview/messages'

let instances = 0

async function signedAddress(id: string): Promise<string> {
    const db = currentDb()
    if (!db) throw new Error('nobody is signed in')
    return (await filesOf(db).fileUrl(id)).url
}

/** Another number for each editor that the page must build: for another surface, and for another shared document. */
function usePageGeneration({ generation = 0, collab }: UseRichEditorOptions): number {
    const document = collab?.document
    const field = collab?.field
    const [last, setLast] = useState({ number: 1, generation, document, field })
    if (last.generation === generation && last.document === document && last.field === field) {
        return last.number
    }
    const number = last.number + 1
    setLast({ number, generation, document, field })
    return number
}

/** The page does not know the theme, so it gets the values and not the names of the tokens. */
function useVariables({ scale }: UseRichEditorOptions, backgroundColor: string) {
    const values = useCSSVariable(Object.values(EDITOR_COLORS))
    const colors = Object.keys(EDITOR_COLORS).map((name, at) => [name, String(values[at] ?? '')])
    return {
        ...Object.fromEntries(colors),
        ...editorScaleVars(scale),
        '--editor-background-color': backgroundColor,
    }
}

/** What the web editor has too. The page answers to nothing else. */
const commandsFrom = (
    commands: EditorCommands,
    subscribeLinkShortcut: EditorCommands['subscribeLinkShortcut']
): EditorCommands => ({
    toggleBold: commands.toggleBold,
    toggleItalic: commands.toggleItalic,
    toggleUnderline: commands.toggleUnderline,
    toggleBulletList: commands.toggleBulletList,
    toggleOrderedList: commands.toggleOrderedList,
    toggleBlockquote: commands.toggleBlockquote,
    toggleHeading: commands.toggleHeading,
    toggleCode: commands.toggleCode,
    toggleCodeBlock: commands.toggleCodeBlock,
    setLink: commands.setLink,
    removeLink: commands.removeLink,
    insertImage: commands.insertImage,
    undo: commands.undo,
    redo: commands.redo,
    subscribeLinkShortcut,
})

// A popover beside text that scrolled away would be at the wrong place
const dismissPopovers = () =>
    publishUiMessage(makeMessage('ui', UI_POPOVER_DISMISS_ON_SCROLL, null))

/**
 * The rich text editor of the native app: the editor of the web, in a page of its own in a web view. It has the same
 * schema, the same commands and the same Markdown. `rich-page-host.ts` has the talk with the page.
 */
export function useNativeRichEditor(options: UseRichEditorOptions = {}): RichEditorResult {
    const { collab, triggers, editable = true, overlayKey } = options
    const latest = useRef(options)
    latest.current = options

    const generation = usePageGeneration(options)
    const [editorInstanceId] = useState(() => `rich-${++instances}`)
    const linkShortcut = useLinkShortcutListeners()
    const hasLinkShortcut = useSyncExternalStore(
        linkShortcut.subscribePresence,
        linkShortcut.hasListeners,
        linkShortcut.hasListeners
    )

    const onKey = (key: PageKey) => {
        if (key === 'link') linkShortcut.fire()
        else if (key === 'submit') latest.current.onSubmitShortcut?.()
        else latest.current.onEscape?.()
    }
    // The host lives as long as the page, and it is there before the page is
    const page = useRef<ReturnType<typeof useWebViewEditor> | null>(null)
    const [host] = useState(() =>
        createRichPageHost({
            post: message => page.current?.postMessage?.(message) ?? false,
            focus: position => page.current?.editor.focus(position === 'keep' ? 'end' : position),
            fileUrl: signedAddress,
            onKey,
            onLink: followLink,
            onFilesLeft: tellNotAdded,
        })
    )

    const themeBackground = useThemeColor('background')
    const backgroundColor = options.theme?.backgroundColor ?? themeBackground
    const config: PageConfig = {
        placeholder: options.placeholder ?? '',
        characterLimit: options.characterLimit,
        editable,
        label: options.accessibilityLabel,
        triggers: (triggers ?? []).map(
            ({ id, char, limit, insertTemplate, insertsMentionNode }) => ({
                id,
                char,
                limit,
                insertTemplate,
                insertsMentionNode,
            })
        ),
        hasSubmitShortcut: options.onSubmitShortcut !== undefined,
        hasLinkShortcut,
        variables: useVariables(options, backgroundColor),
        editorInstanceId,
    }
    const triggerItems = useMemo(
        () => (triggers ?? []).map(({ id, allItems }) => ({ triggerId: id, items: allItems })),
        [triggers]
    )

    // Before the effects of the page, which ask for `init`
    useEffect(() => {
        host.update({
            generation,
            config,
            format: options.contentFormat ?? 'html',
            text: options.initialContent ?? '',
            collab,
            triggerItems,
            autofocus: options.autofocus ?? false,
        })
    })

    const isShared = collab !== undefined
    const editor = useMemo(() => host.handleOf(generation, isShared), [host, generation, isShared])
    const isUnreadable = useSyncExternalStore(
        editor.onChange,
        editor.isUnreadable,
        editor.isUnreadable
    )

    const result = useWebViewEditor({
        editorHtml,
        initPayload: host.init,
        generation,
        // Else the hidden input of Android waits for a focus that such a text never gets
        editable: editable && !isUnreadable,
        backgroundColor,
        instanceKey: editorInstanceId,
        minHeight: options.minHeight,
        // The view around it scrolls
        scrollEnabled: false,
        onFocusChange: isFocused =>
            isFocused ? latest.current.onFocus?.() : latest.current.onBlur?.(),
        onScroll: dismissPopovers,
        onPageLost: host.lose,
        onUiMessage: publishUiMessage,
        onMessage: host.receive,
    })
    page.current = result

    const { webViewRef, measureRef } = result
    useEffect(() => {
        if (!overlayKey) return
        return registerEditorOverlay(overlayKey, {
            webViewRef: webViewRef ?? null,
            measureRef,
            editorInstanceId,
        })
    }, [overlayKey, webViewRef, measureRef, editorInstanceId])

    const commands = useMemo(
        () => commandsFrom(result.commands, linkShortcut.subscribe),
        [result.commands, linkShortcut]
    )
    const isReady = useSyncExternalStore(host.subscribe, host.mounted, host.mounted) === generation
    return {
        ...result,
        editor,
        commands,
        toolbarState: isReady ? result.toolbarState : richToolbarStateOf(null),
        isReady,
    }
}
