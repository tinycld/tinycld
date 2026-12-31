import {
    createEditorStateStore,
    type EditorStateStore,
} from '@tinycld/core/client/internal/lib/editor/editor-state-store'
import {
    createHeightStore,
    type HeightStore,
} from '@tinycld/core/client/internal/lib/editor/height-store'
import { CaretScrollContext } from '@tinycld/core/client/internal/lib/editor/native-host/caret-scroll'
import { focusInput } from '@tinycld/core/client/internal/lib/editor/native-host/focus-input'
import { createFieldKeeper } from '@tinycld/core/client/internal/lib/editor/native-host/keep-field-focus'
import { createPageFocus } from '@tinycld/core/client/internal/lib/editor/native-host/page-focus'
import { editorPages } from '@tinycld/core/client/internal/lib/editor/native-host/page-pool'
import { useKeyboardInset } from '@tinycld/core/client/internal/lib/editor/native-host/use-keyboard-inset'
import {
    isEditorFocused,
    releaseEditorFocus,
    setEditorFocused,
} from '@tinycld/core/client/internal/lib/shortcuts/editor-focus-state'
import { log } from '@tinycld/core/client/lib/logger'
import { One } from 'one'
import {
    type RefObject,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from 'react'
import { AppState, Keyboard, TextInput, View, type ViewInstance } from 'react-native'
import { deriveToolbarState } from './derive-toolbar-state'
import { type EditorMessage, makeMessage, readEditorMessage } from './message-bus/types'
import {
    APP_FOCUS,
    APP_INIT,
    APP_TYPED,
    EDITOR_READY,
    FORMAT_SET_EDITABLE,
    STATE_UPDATE,
    UI_CARET,
    UI_CONTENT_HEIGHT,
    UI_DOCUMENT_SCROLL,
    UI_FOCUS_TAKEN,
} from './rich/webview/protocol'
import type { EditorHandle, EditorResult } from './types'
import { buildWebViewEditorCommands, type PostEditorMessage } from './webview-editor-commands'

export interface UseWebViewEditorOptions {
    /** The whole page in one text, as `scripts/build-editor-page.mjs` writes it. */
    editorHtml: string
    /**
     * What the page needs to build its editor. It is read when the page is ready, and again for each new `generation` and
     * for each page that starts again. Never put a credential in it: the text of a user is in the same page.
     */
    initPayload: () => unknown
    /** A higher number gives the page a new `initPayload`. A state with another `generation` in it is then too late. */
    generation?: number
    editable: boolean
    /** The color behind a page that shows nothing yet. */
    backgroundColor?: string
    /** Makes room below the text for the keyboard. Only for a page that scrolls itself. */
    avoidKeyboard?: boolean
    /** The name of the page. Two editors on the screen must not have the same one. */
    instanceKey?: string
    /** The page scrolls, and fills its parent. False: it grows with its text, for an editor in a view that scrolls. */
    scrollEnabled?: boolean
    /** In px. The page tells its height only when it has a text, and with no height at all nothing shows. */
    minHeight?: number
    onFocusChange?: (isFocused: boolean) => void
    /** The page scrolled, so a popover is not at its place any more. */
    onScroll?: () => void
    /** The page stopped, and all that it had is gone. The next one gets `initPayload` when it is ready. */
    onPageLost?: () => void
    onUiMessage?: (message: EditorMessage) => void
    onCommentMessage?: (message: EditorMessage) => void
    onFindReplaceMessage?: (message: EditorMessage) => void
    /** The list of suggestions sends `{ kind, payload }`, with no namespace. */
    onSuggestionMessage?: (kind: string, payload: unknown) => void
    /** Each message with a namespace that no function above gets. */
    onMessage?: (message: EditorMessage) => void
}

/** The init that the page got last. */
interface PostedInit {
    generation: number
    epoch: number
}

/** Each generation goes to each page one time. `epoch` counts the pages that were ready, and is 0 before the first. */
function shouldPostInit(last: PostedInit | null, generation: number, epoch: number): boolean {
    if (epoch === 0) return false
    return last === null || generation > last.generation || epoch !== last.epoch
}

/**
 * The value of these comes from a dialog or a file picker. An upload can end while the user types in another field, and
 * the text would then take the focus. No screen on native inserts an image now: the first one must remember the input that
 * has the focus at the start of the upload.
 */
const DIALOG_COMMANDS = new Set(['set-link', 'insert-image'])

let instances = 0

/** The value of the first render. It stays the same object, also when React drops the values of a memo. */
function useOnce<T>(create: () => T): T {
    return useState(create)[0]
}

const numberIn = (payload: unknown, name: string): number | null => {
    if (typeof payload !== 'object' || payload === null) return null
    const value: unknown = Object.entries(payload).find(([key]) => key === name)?.[1]
    return typeof value === 'number' ? value : null
}

/** The list of suggestions has a shape of its own, with no `type`. */
function readSuggestion(data: string): { kind: string; payload: unknown } | null {
    let value: unknown
    try {
        value = JSON.parse(data)
    } catch {
        return null
    }
    if (typeof value !== 'object' || value === null || !('kind' in value)) return null
    if (value.kind !== 'suggestion.changed') return null
    return { kind: value.kind, payload: 'payload' in value ? value.payload : null }
}

type MeasuredView = RefObject<ViewInstance | null>

const placeOf = (ref: MeasuredView) =>
    new Promise<{ x: number; y: number; height: number } | null>(resolve => {
        if (!ref.current) resolve(null)
        else ref.current.measureInWindow((x, y, _width, height) => resolve({ x, y, height }))
    })

// An empty text for a text that nobody asked for would be saved over a record
const noText = async (): Promise<never> => {
    throw new Error('this page gives its text to nobody')
}

/**
 * An editor that runs in a page of its own, in a web view. Only the native app has it: on the web an editor is a part of
 * the page of the app.
 *
 * The page stays while `EditorComponent` goes from one place on the screen to another. It ends with the component that
 * calls this hook.
 */
export function useWebViewEditor(options: UseWebViewEditorOptions): EditorResult {
    const {
        editorHtml,
        generation = 0,
        editable,
        backgroundColor,
        avoidKeyboard = true,
        instanceKey,
        scrollEnabled = true,
        minHeight = 72,
    } = options
    // The page lives longer than one render, and it calls the functions of the last one
    const latest = useRef(options)
    latest.current = options

    const key = useOnce(() => instanceKey ?? `webview-${++instances}`)
    const stateStore = useOnce(createEditorStateStore)
    const heightStore = useOnce(createHeightStore)
    // Empty while the page does not have the focus
    const caretStore = useOnce(createEditorStateStore)
    const measureRef: MeasuredView = useRef(null)
    const isFocused = useRef(false)
    const hasPage = useRef(false)
    const [pageEpoch, setPageEpoch] = useState(0)

    const post = useCallback<PostEditorMessage>(
        message => editorPages.post(key, JSON.stringify(message)),
        [key]
    )
    const pageFocus = useOnce(() =>
        createPageFocus({
            input: focusInput,
            place: () => placeOf(measureRef),
            give: (position, isFirst) => {
                editorPages.focus(key, isFirst)
                post(makeMessage('app', APP_FOCUS, position))
            },
            giveEarly: text => {
                post(makeMessage('app', APP_TYPED, text))
            },
        })
    )

    const fieldKeeper = useOnce(() =>
        createFieldKeeper({
            focused: () => TextInput.State.currentlyFocusedInput(),
            isEditorFocused,
            isKeyboardVisible: () => Keyboard.isVisible(),
            isThere: field => field.isConnected,
            focus: field => TextInput.State.focusTextInput(field),
        })
    )

    /** The shortcuts of the app must know it: they see only the focus of a text input, and not the one of a page. */
    const noteFocus = useCallback(
        (next: boolean) => {
            if (isFocused.current === next) return false
            isFocused.current = next
            setEditorFocused(next)
            if (!next) caretStore.set({})
            return true
        },
        [caretStore]
    )

    const forgetPage = useCallback(() => {
        if (!hasPage.current) return
        hasPage.current = false
        stateStore.set({})
        pageFocus.reset()
        pageFocus.endHold()
        if (noteFocus(false)) latest.current.onFocusChange?.(false)
        latest.current.onPageLost?.()
    }, [stateStore, pageFocus, noteFocus])

    const receiveUi = useCallback(
        (message: EditorMessage) => {
            const { type, payload } = message
            if (type === UI_DOCUMENT_SCROLL) latest.current.onScroll?.()
            else if (type === UI_FOCUS_TAKEN) fieldKeeper.giveBack()
            else if (type === UI_CARET) caretStore.set(payload)
            else if (type === UI_CONTENT_HEIGHT) {
                const height = numberIn(payload, 'height')
                if (height !== null && height > 0) heightStore.set(height)
            } else latest.current.onUiMessage?.(message)
        },
        [heightStore, caretStore, fieldKeeper]
    )

    const receive = useCallback(
        (data: string) => {
            const now = latest.current
            const message = readEditorMessage(data)
            if (!message) {
                const suggestion = readSuggestion(data)
                if (suggestion) now.onSuggestionMessage?.(suggestion.kind, suggestion.payload)
                return
            }
            const { namespace, type, payload } = message
            if (namespace === null) {
                if (type === EDITOR_READY) {
                    // A page can load again with no word about its end
                    forgetPage()
                    hasPage.current = true
                    setPageEpoch(epoch => epoch + 1)
                } else if (type === STATE_UPDATE) {
                    const own = numberIn(payload, 'generation')
                    if (own !== null && own !== (now.generation ?? 0)) return
                    stateStore.set(payload)
                    const next = stateStore.get().isFocused
                    if (typeof next !== 'boolean') return
                    pageFocus.note(next)
                    if (noteFocus(next)) now.onFocusChange?.(next)
                }
                return
            }
            const named = { ...message, namespace }
            if (namespace === 'comment') now.onCommentMessage?.(named)
            else if (namespace === 'find-replace') now.onFindReplaceMessage?.(named)
            else if (namespace === 'ui') receiveUi(named)
            else now.onMessage?.(named)
        },
        [forgetPage, receiveUi, stateStore, pageFocus, noteFocus]
    )

    // Not in the effect of the page: another color must not start the page again
    const firstColor = useOnce(() => backgroundColor)
    useEffect(
        () =>
            editorPages.add({
                key,
                html: editorHtml,
                scrollEnabled,
                backgroundColor: firstColor,
                onMessage: receive,
                onLost: forgetPage,
                onLayout: pageFocus.noteLayout,
                onTouch: fieldKeeper.noteTouch,
            }),
        [key, editorHtml, scrollEnabled, firstColor, receive, forgetPage, pageFocus, fieldKeeper]
    )
    useEffect(() => editorPages.restyle(key, backgroundColor), [key, backgroundColor])
    // An editor that goes away with the focus never says that it lost it
    useEffect(
        () => () => {
            releaseEditorFocus(isFocused.current)
            isFocused.current = false
        },
        []
    )

    useEffect(() => {
        post(makeMessage('format', FORMAT_SET_EDITABLE, editable))
    }, [post, editable])
    // The end comes after the page left its place on the screen, because that is in the render before this effect
    useEffect(() => {
        pageFocus.setWritable(editable)
        return () => pageFocus.setWritable(false)
    }, [pageFocus, editable])
    useEffect(() => pageFocus.watchInput(), [pageFocus])
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            if (state === 'background') pageFocus.endHold()
        })
        return () => subscription.remove()
    }, [pageFocus])

    const lastInit = useRef<PostedInit | null>(null)
    useEffect(() => {
        const last = lastInit.current
        if (!shouldPostInit(last, generation, pageEpoch)) return
        if (last && last.generation !== generation) {
            // The editor of the last generation tells nothing any more, so its focus and its state end here
            stateStore.set({})
            pageFocus.reset()
            noteFocus(false)
        }
        // A page that starts again gets the init when it is ready. Before that, the message would go nowhere.
        if (!hasPage.current) return
        if (!post(makeMessage('app', APP_INIT, latest.current.initPayload()))) return
        lastInit.current = { generation, epoch: pageEpoch }
        log.debug('core.editor.webview', 'init', { key, generation, pageEpoch })
    }, [post, key, generation, pageEpoch, stateStore, pageFocus, noteFocus])

    const measure = useCallback(() => placeOf(measureRef), [])
    useKeyboardInset(post, measure, avoidKeyboard && scrollEnabled)

    const editor = useMemo<EditorHandle>(
        () => ({
            getHTML: noText,
            getText: noText,
            setContent: () => {},
            clear: () => {},
            focus: position => pageFocus.focus(position ?? 'end'),
            getSelection: async () => null,
        }),
        [pageFocus]
    )
    const commands = useMemo(() => {
        // Here and not in each command, so that a new command has it too
        return buildWebViewEditorCommands(message => {
            const isPosted = post(message)
            // A dialog or a menu took the focus of the web view with an input of its own. That input loses the focus before
            // the page gets it, and only now the app can see that it has the focus.
            pageFocus.focusAfterCommand({
                hasInput: TextInput.State.currentlyFocusedInput() != null,
                isFromDialog: DIALOG_COMMANDS.has(message.type),
            })
            return isPosted
        })
    }, [post, pageFocus])
    const EditorComponent = useMemo(
        () =>
            function WebViewEditor() {
                return (
                    <EditorBox
                        name={key}
                        heightStore={heightStore}
                        caretStore={caretStore}
                        minHeight={minHeight}
                        isGrowing={!scrollEnabled}
                        measureRef={measureRef}
                        onShow={pageFocus.show}
                    />
                )
            },
        [key, heightStore, caretStore, minHeight, scrollEnabled, pageFocus]
    )
    // For the popovers of `AnchoredOverlayController`, which post their answers to it
    const webViewRef = useMemo(
        () => ({
            current: {
                postMessage: (data: string) => {
                    editorPages.post(key, data)
                },
            },
        }),
        [key]
    )

    const state = useEditorState(stateStore)
    return {
        editor,
        EditorComponent,
        commands,
        toolbarState: deriveToolbarState(state),
        webViewRef,
        measureRef,
        postMessage: post,
        isReady: state.isReady === true,
        pageEpoch,
    }
}

const useEditorState = (store: EditorStateStore) =>
    useSyncExternalStore(store.subscribe, store.get, store.get)

interface EditorBoxProps {
    name: string
    heightStore: HeightStore
    caretStore: EditorStateStore
    minHeight: number
    isGrowing: boolean
    measureRef: MeasuredView
    onShow: () => () => void
}

/** The place on the screen where the page shows. Only this renders for another height of the text. */
function EditorBox({
    name,
    heightStore,
    caretStore,
    minHeight,
    isGrowing,
    measureRef,
    onShow,
}: EditorBoxProps) {
    const height = useSyncExternalStore(heightStore.subscribe, heightStore.get, heightStore.get)
    // In the commit that moves the web view. After it, the page can already say that it lost the focus.
    useLayoutEffect(onShow, [onShow])
    const caret = useEditorState(caretStore)
    const scroll = useContext(CaretScrollContext)
    useEffect(() => {
        const top = numberIn(caret, 'top')
        const bottom = numberIn(caret, 'bottom')
        // A page that scrolls itself keeps its caret on the screen
        if (!isGrowing || top === null || bottom === null) return
        void scroll?.reveal({ top, bottom }, async () => (await placeOf(measureRef))?.y ?? null)
    }, [caret, scroll, isGrowing, measureRef])
    // `flexShrink`: a parent with too little room would else cut the text
    const size = isGrowing
        ? { height: Math.max(height ?? 0, minHeight), flexShrink: 0 }
        : { flex: 1, minHeight }
    return (
        <View ref={measureRef} style={size}>
            <One.UI.PortalHost name={name} style={FILL} />
        </View>
    )
}

const FILL = { flex: 1 }
