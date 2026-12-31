import { DraftRow } from '@tinycld/core/client/internal/components/editor/DraftRow'
import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
import {
    clearDraft,
    useHasOlderDraft,
} from '@tinycld/core/client/internal/lib/editor/warm/draft-store'
import {
    type ContinuedText,
    createEditorSession,
    type EditorSession,
} from '@tinycld/core/client/internal/lib/editor/warm/editor-session'
import {
    discardUnsaved,
    hasChangedSince,
    type KeptText,
    useHasHiddenMessage,
    useUnsavedTexts,
} from '@tinycld/core/client/internal/lib/editor/warm/kept-texts'
import { useWarmEditor } from '@tinycld/core/client/internal/lib/editor/warm/use-warm-editor'
import type { SurfaceId } from '@tinycld/core/client/internal/lib/editor/warm/warm-editor-store'
import type { EditorCommands, EditorToolbarState } from '@tinycld/core/client/lib/editor/types'
import {
    type ComponentType,
    forwardRef,
    type ReactNode,
    type RefObject,
    useCallback,
    useEffect,
    useImperativeHandle,
    useMemo,
    useRef,
    useState,
} from 'react'
import {
    type GestureResponderEvent,
    Platform,
    Pressable,
    Text,
    View,
    type ViewInstance,
} from 'react-native'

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
    /**
     * Drops what the user typed in this edit, and ends it. A text that the server refused before stays for the next edit.
     * Escape does it too, unless `onEscape` of `editorOptions` returns true.
     */
    cancel: () => void
    /** The surface has an editor to type in, now and not at the last render. */
    isEditing: () => boolean
}

export interface LazyEditorRenderSlots {
    /** The row above the surface, or null without `renderHeader`. */
    header: ReactNode
    /** The read view, or the editor. */
    body: ReactNode
    /**
     * The row for a text that is not saved, or for a message that was perhaps not sent, or null. Show it below `body`:
     * without it, the user does not hear of a text that a reload interrupted.
     */
    draftNotice: ReactNode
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
    /**
     * Gets the text to save. When it throws, the edit goes on.
     *
     * It does not run when the user changed nothing: `onCancel` runs then. A parent that waits for the end of the edit,
     * as with `startOpen`, needs both.
     *
     * Give back the promise of the save (`mutateAsync` of `useMutation`): the edit ends at once, and when the server
     * refuses the text, it comes back at the next edit. Nobody can bring the text back when this returns nothing. A
     * mutation of core has its own message for the user. Each other failure gets one here.
     *
     * The promise must end, with the time limit of the request at the latest: until then the text stays in memory.
     *
     * The type refuses the transaction of a collection. It has no `then`, so its failure would not come here.
     */
    onCommit: (content: string) => Promise<unknown> | undefined
    /** The user dropped the edit, or changed nothing. */
    onCancel?: () => void
    /**
     * Gets the changed text of an edit that ends with no save: a reply that someone began. Keep it (`useDraftStore`) and
     * give it back as `value`. An empty text means that the user emptied the draft. Without this and without
     * `commitOnDisplace`, the surface itself keeps the text until it opens again.
     *
     * A cancel does not come here. Clear the draft in `onCancel` too, or the dropped text shows again.
     */
    onRelease?: (content: string) => void
    /**
     * Edits from the start, with no press. For a surface that a parent shows when the edit begins and removes when it
     * ends. Give `onCancel` too: nothing else tells the parent of an edit that ends with no change. The surface then
     * shows `readView`.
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
    /** What the text is, such as "Description". It names the editor, and the button that starts the edit. */
    accessibilityLabel?: string
}

/**
 * Shows a text, and the one editor of the app in its place when someone edits it. It loses no text that is in the editor:
 * each edit ends with a save, a cancel of the user, or a text that is kept. On Android, most keys that come before
 * the editor has the focus go into the text too: not those of the first 0.1 to 0.3 s after the press. On iOS they are lost while the editor goes from one surface to another,
 * about 200 ms, because the keyboard has no text to write to (G22).
 *
 * The device has a copy of the text of an open edit. After a reload, a record shows its saved text with a row below it,
 * and a reply box shows the text itself. A message that was on its way to the server has a row too.
 *
 * It does not know the format of the text. `readView` shows it, and `contentFormat` says how to read it.
 */
export const LazyEditor = forwardRef<LazyEditorHandle, LazyEditorProps>(
    function LazyEditor(props, ref) {
        const { body, draftNotice, handle } = useLazyEditor(props)
        useImperativeHandle(ref, () => handle, [handle])
        return (
            <>
                {body}
                {draftNotice}
            </>
        )
    }
)

interface DraftNoticeOf {
    props: LazyEditorProps
    session: EditorSession
    isOpen: boolean
    continued: ContinuedText | null
    focusEditButton: () => void
}

function useDraftNotice(options: DraftNoticeOf): ReactNode {
    const { props, session, isOpen, continued, focusEditButton } = options
    const { surfaceId, value, canEdit, editorOptions, accessibilityLabel: name } = props
    // The value of a box is its draft, so it never changed in the meantime
    const isReply = props.onRelease !== undefined && !props.commitOnDisplace
    const hasDraft = isReply && value.trim() !== ''
    const text = useUnsavedTexts(surfaceId, value, hasDraft).at(-1)
    const hasHiddenMessage = useHasHiddenMessage(surfaceId, hasDraft)
    const isOlderDraft = useHasOlderDraft(surfaceId) && hasDraft && !text
    if (!canEdit || editorOptions.collab) return null

    const discard = {
        label: 'Discard',
        testID: 'editor-draft-discard',
        onPress: () => {
            discardUnsaved(surfaceId)
            focusEditButton()
        },
    }
    const goOn = {
        label: 'Continue',
        testID: 'editor-draft-continue',
        onPress: session.goOn,
    }
    if (isOpen && continued?.isBlocked) {
        if (!text) return null
        const drop = {
            ...discard,
            onPress: () => {
                // First the text: the end of the edit would store it again
                discardUnsaved(surfaceId)
                session.cancel()
                focusEditButton()
            },
        }
        // A text that Markdown cannot hold is only there as HTML, and that is better than nothing
        const shown = text.text ?? text.html ?? ''
        return <DraftRow name={name} state="blocked" text={shown} actions={[drop]} />
    }
    if (isOpen && continued && continued.unreadable !== null) {
        const drop = {
            ...discard,
            onPress: () => {
                session.discard()
                clearDraft(surfaceId)
                focusEditButton()
            },
        }
        const shown = continued.unreadable
        return <DraftRow name={name} state="unreadable" text={shown} actions={[drop]} />
    }
    if (isOpen ? continued?.isOlder : isOlderDraft) {
        const drop = {
            ...discard,
            onPress: () => {
                if (isOpen) session.cancel()
                clearDraft(surfaceId)
                focusEditButton()
            },
        }
        return <DraftRow name={name} state="older" actions={[goOn, drop]} />
    }
    if (hasHiddenMessage && !text) {
        return <DraftRow name={name} state="hiddenMessage" actions={[discard]} />
    }
    if (isOpen) {
        if (isReply || !continued || !hasChangedSince(value, continued.began)) return null
        const takeSaved = {
            label: 'Use the saved text',
            testID: 'editor-draft-use-saved',
            onPress: () => {
                session.takeSaved()
                focusEditButton()
            },
        }
        return <DraftRow name={name} state="changed" actions={[takeSaved]} />
    }
    if (!text) return null
    const state = stateOf(text, !isReply && hasChangedSince(value, text.began))
    return <DraftRow name={name} state={state} actions={[goOn, discard]} />
}

function stateOf({ isSent, isOlder }: KeptText, isChanged: boolean) {
    if (isSent) return 'message'
    // Before `changed`, which the open edit tells too
    if (isOlder) return 'older'
    return isChanged ? 'changed' : 'unsaved'
}

/**
 * The button of a row goes away with the row. The focus then goes to the button that starts the edit, or a user of the
 * keyboard begins again at the top of the page. Only on the web: on native, no key moves the focus there.
 */
function useEditButtonFocus() {
    const editButton = useRef<ViewInstance>(null)
    const focusEditButton = useCallback(() => {
        // After the render that shows the read view
        if (Platform.OS === 'web') requestAnimationFrame(() => editButton.current?.focus())
    }, [])
    return { editButton, focusEditButton }
}

/** `LazyEditor` for a caller that puts the header and the text in different parents, for example a header that sticks. */
export function useLazyEditor(props: LazyEditorProps): LazyEditorRenderSlots {
    const { surfaceId, value, contentFormat, editorOptions, startOpen = false } = props
    const [isOpen, setIsOpen] = useState(startOpen)
    const [continued, setContinued] = useState<ContinuedText | null>(null)
    const [session] = useState(() => createEditorSession(setIsOpen, setContinued))
    const { editButton, focusEditButton } = useEditButtonFocus()
    const draftNotice = useDraftNotice({ props, session, isOpen, continued, focusEditButton })

    const lease = useWarmEditor(
        surfaceId,
        {
            accessibilityLabel: props.accessibilityLabel,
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
            onEscape: () => {
                if (!editorOptions.onEscape?.()) session.cancel()
                return true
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
    const readView = <ReadView {...props} editButton={editButton} onEdit={session.open} />
    return {
        // Also while nobody edits: the row keeps its height, so the text does not move when the toolbar comes
        header: props.renderHeader?.({ isEditing: slots !== null, slots }) ?? null,
        body: slots ? props.renderEditor(slots) : readView,
        draftNotice,
        handle,
    }
}

interface ReadViewProps
    extends Pick<LazyEditorProps, 'readView' | 'canEdit' | 'testID' | 'accessibilityLabel'> {
    onEdit: LazyEditorHandle['edit']
    editButton: RefObject<ViewInstance | null>
}

/** On the web a link of the text is an element of its own in the press target, and a press on it only follows it. */
const isOnLink = (event: GestureResponderEvent) => {
    const target: unknown = event.target
    return Platform.OS === 'web' && target instanceof Element && target.closest('a[href]') !== null
}

/**
 * The text is not in the button: a screen reader reads a button as one label, without the text and its links. So a press
 * on the text is only for a pointer, and the button beside it is for all others.
 */
function ReadView(props: ReadViewProps) {
    const { readView, canEdit, onEdit, editButton, testID, accessibilityLabel } = props
    if (!canEdit) return <>{readView}</>
    return (
        <View>
            <Pressable
                testID={testID}
                accessible={false}
                focusable={false}
                tabIndex={-1}
                onPress={event => {
                    if (!isOnLink(event)) onEdit(pressPoint(event))
                }}
            >
                {readView}
            </Pressable>
            <EditButton
                button={editButton}
                label={accessibilityLabel ? `Edit: ${accessibilityLabel}` : 'Edit'}
                onEdit={onEdit}
            />
        </View>
    )
}

/** Shows only with the focus of the keyboard. A pointer passes through it to the text, also when it shows. */
function EditButton({
    button,
    label,
    onEdit,
}: Pick<ReadViewProps, 'onEdit'> & { button: ReadViewProps['editButton']; label: string }) {
    return (
        <Pressable
            ref={button}
            accessibilityRole="button"
            accessibilityLabel={label}
            // On native a screen reader cannot press what a finger cannot, so it calls the action
            accessibilityActions={ACTIVATE}
            onAccessibilityAction={() => onEdit()}
            onPress={() => onEdit()}
            pointerEvents="none"
            className="absolute right-0 top-0 rounded-md border border-transparent px-2 py-0.5 web:outline-none web:focus-visible:border-border web:focus-visible:bg-background web:focus-visible:ring-2 web:focus-visible:ring-ring group"
        >
            {/* Not a transparent color: Android draws that text in black */}
            <Text className="text-xs text-foreground opacity-0 web:group-focus-visible:opacity-100">
                Edit
            </Text>
        </Pressable>
    )
}

const ACTIVATE = [{ name: 'activate' }]
