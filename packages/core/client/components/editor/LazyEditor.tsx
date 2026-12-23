import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
import { createEditorSession } from '@tinycld/core/client/internal/lib/editor/warm/editor-session'
import { useWarmEditor } from '@tinycld/core/client/internal/lib/editor/warm/use-warm-editor'
import type { EditorCommands, EditorToolbarState } from '@tinycld/core/client/lib/editor/types'
import type { SurfaceId } from '@tinycld/core/client/lib/editor/warm/warm-editor-store'
import {
    type ComponentType,
    forwardRef,
    type ReactNode,
    useEffect,
    useImperativeHandle,
    useMemo,
    useState,
} from 'react'
import { Pressable } from 'react-native'

/** The part of a press event that has its place. */
export interface PressPoint {
    pageX?: number
    pageY?: number
}

/**
 * The point of the viewport that the user pressed, or undefined: a press of the keyboard or of a screen reader has none.
 * A parent that decides itself when a surface edits gives it as `openAt`.
 */
export function pressPoint(event?: {
    nativeEvent?: PressPoint
}): { x: number; y: number } | undefined {
    const { pageX, pageY } = event?.nativeEvent ?? {}
    if (typeof pageX !== 'number' || typeof pageY !== 'number') return undefined
    return { x: pageX, y: pageY }
}

export interface LazyEditorSlots {
    EditorComponent: ComponentType
    commands: EditorCommands
    toolbarState: EditorToolbarState
    submit: () => void
    cancel: () => void
}

export interface LazyEditorHeaderState {
    isEditing: boolean
    /** Null while nobody edits: a toolbar has nothing to act on then. */
    slots: LazyEditorSlots | null
}

/** Drives the surface from another place, such as a Reply button or a shortcut. It is the same object at each render. */
export interface LazyEditorHandle {
    /**
     * Starts the edit, or takes the editor back for an edit that another surface interrupted. An edit that runs keeps
     * its text. The caret goes to `at`, a point of the viewport, or to the end.
     */
    edit: (at?: { x: number; y: number }) => void
    submit: () => void
    /** Drops the text and ends the edit, as Escape does. */
    cancel: () => void
    /** The surface has an editor to type in, now and not at the last render. */
    isEditing: () => boolean
}

export interface LazyEditorRenderSlots {
    /** The row above the surface, or null without `renderHeader`. */
    header: ReactNode
    /** The read view, or the editor. */
    body: ReactNode
    handle: LazyEditorHandle
}

export interface LazyEditorProps {
    /**
     * Shown while this surface has no editor: nobody edits, another surface took the editor, or it still loads. The
     * user presses it to edit, so it must show something, such as the placeholder of an empty text.
     */
    readView: ReactNode
    /** The saved text, in `contentFormat`. */
    value: string
    contentFormat: 'markdown' | 'html'
    editorOptions: UseRichEditorOptions
    /** Another name for each surface that is on the screen at the same time. */
    surfaceId: SurfaceId
    canEdit: boolean
    /**
     * Saves the text when another surface takes the editor, or when this one goes away. For the edit of a record.
     * Without it, `onRelease` gets the text.
     */
    commitOnDisplace?: boolean
    /** Gets the text to save. It throws when it cannot take the text, and the edit then goes on. */
    onCommit: (content: string) => void
    /** The user dropped the edit, or changed nothing. */
    onCancel?: () => void
    /**
     * Gets the text of an edit that ends with no save: a reply that someone began. Keep it (`useDraftStore`) and give it
     * back as `value`. Without this and without `commitOnDisplace`, the surface itself keeps the text until it opens
     * again.
     */
    onRelease?: (content: string) => void
    /**
     * Edits from the start, with no press. For a surface that a parent shows when the edit begins and removes when it
     * ends.
     */
    startOpen?: boolean
    /** Where the user pressed, for `startOpen`. See `pressPoint`. */
    openAt?: { x: number; y: number }
    /** Empties the editor after a save and stays open, for the next message in the same box. */
    stayOpenOnCommit?: boolean
    renderEditor: (slots: LazyEditorSlots) => ReactNode
    /** A row above the surface, in the place that the caller gives it. Only `useLazyEditor` returns it. */
    renderHeader?: (state: LazyEditorHeaderState) => ReactNode
    testID?: string
    accessibilityLabel?: string
}

/**
 * Shows a text, and the one editor of the app in its place when someone edits it. It loses no typed character: each edit
 * ends with a save, a cancel of the user, or a text that is kept.
 *
 * It does not know the format of the text. `readView` shows it, and `contentFormat` says how to read it.
 */
export const LazyEditor = forwardRef<LazyEditorHandle, LazyEditorProps>(
    function LazyEditor(props, ref) {
        const { body, handle } = useLazyEditor(props)
        useImperativeHandle(ref, () => handle, [handle])
        return <>{body}</>
    }
)

/** `LazyEditor` for a caller that puts the header and the text in different parents, for example a header that sticks. */
export function useLazyEditor(props: LazyEditorProps): LazyEditorRenderSlots {
    const { surfaceId, value, contentFormat, editorOptions, startOpen = false } = props
    const [isOpen, setIsOpen] = useState(startOpen)
    const [session] = useState(() => createEditorSession(setIsOpen))

    const lease = useWarmEditor(
        surfaceId,
        {
            ...editorOptions,
            contentFormat,
            initialContent: value,
            onFocus: () => {
                session.noteFocus(true)
                editorOptions.onFocus?.()
            },
            // The edit goes on without the focus: a menu of the toolbar or a dialog takes it too
            onBlur: () => {
                session.noteFocus(false)
                editorOptions.onBlur?.()
            },
            onSubmitShortcut: () => {
                editorOptions.onSubmitShortcut?.()
                session.submit()
            },
        },
        session.leave
    )

    useEffect(() => {
        session.sync(
            {
                ...props,
                startOpen,
                commitOnDisplace: props.commitOnDisplace ?? false,
                stayOpenOnCommit: props.stayOpenOnCommit ?? false,
            },
            lease
        )
    })

    const handle = useMemo<LazyEditorHandle>(
        () => ({
            edit: session.open,
            submit: session.submit,
            cancel: session.cancel,
            isEditing: session.isEditing,
        }),
        [session]
    )

    const editor = isOpen ? lease.result : null
    const slots: LazyEditorSlots | null = editor && {
        EditorComponent: editor.EditorComponent,
        commands: editor.commands,
        toolbarState: editor.toolbarState,
        submit: session.submit,
        cancel: session.cancel,
    }
    return {
        // Also while nobody edits: the row keeps its height, so the text does not move when the toolbar comes
        header: props.renderHeader?.({ isEditing: slots !== null, slots }) ?? null,
        body: slots ? props.renderEditor(slots) : <ReadView {...props} onEdit={session.open} />,
        handle,
    }
}

interface ReadViewProps
    extends Pick<LazyEditorProps, 'readView' | 'canEdit' | 'testID' | 'accessibilityLabel'> {
    onEdit: LazyEditorHandle['edit']
}

function ReadView({
    readView,
    canEdit,
    onEdit,
    testID,
    accessibilityLabel = 'Edit',
}: ReadViewProps) {
    if (!canEdit) return <>{readView}</>
    return (
        <Pressable
            testID={testID}
            onPress={event => onEdit(pressPoint(event))}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
        >
            {readView}
        </Pressable>
    )
}
