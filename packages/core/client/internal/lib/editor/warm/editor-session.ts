import { isNoOpEdit } from '@tinycld/core/client/internal/lib/editor/commit-policy'
import { focusInput } from '@tinycld/core/client/internal/lib/editor/native-host/focus-input'
import {
    EditorGoneError,
    type Replaced,
    type RichEditorHandle,
} from '@tinycld/core/client/internal/lib/editor/rich/handle'
import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
import { isUnreadableHtml } from '@tinycld/core/client/internal/lib/editor/rich/unreadable-json'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { isHandled } from '@tinycld/core/client/internal/lib/handled-errors'
import { currentDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import type { Began } from './draft-storage'
import { draftToContinue, loadDraft } from './draft-store'
import { createEditDraft, type EditDraft } from './edit-draft'
import {
    dropReplaced,
    dropSavedTexts,
    forgetText,
    holdText,
    type KeptText,
    loadKeptTexts,
    markUnsaved,
    putBackTexts,
    refusedTextsOf,
    releaseText,
    removeStored,
    restoreStored,
    separateFrom,
    storeKeptText,
    takeTexts,
    textsToShow,
} from './kept-texts'
import type { LeaveReason, WarmEditorLease } from './types'
import type { SurfaceId } from './warm-editor-store'

type Point = { x: number; y: number }

/** The rules of one surface: when its text is saved, kept as a draft, or dropped. */
export interface SessionRules {
    surfaceId: SurfaceId
    value: string
    contentFormat: 'markdown' | 'html'
    editorOptions: UseRichEditorOptions
    commitOnDisplace: boolean
    startOpen: boolean
    openAt?: Point
    stayOpenOnCommit: boolean
    onCommit: (content: string) => Promise<unknown> | undefined
    onCancel?: () => void
    onRelease?: (content: string) => void
}

/** The text with which the edit began. It says which text at the end is "no change". */
type Start =
    /** The value of the surface. The same text at the end is no change. */
    | { is: 'value' }
    /**
     * A text that another save was still writing, or had just written. The value is older than it, so only this text is
     * no change. When that save fails, this text is a change too: nobody saved it.
     */
    | { is: 'running'; texts: KeptText[]; written: Promise<string | null> }
    /**
     * Texts that nobody saved. The value is no change, and the same texts are one. A cancel puts them back. `html`: the
     * texts as the editor writes them.
     */
    | { is: 'unsaved'; texts: KeptText[]; html: Promise<string> }

const textsOf = (start: Start) => (start.is === 'value' ? [] : start.texts)

/** One edit, from the press to the save. */
interface Session {
    /** The user who types. Nothing of the edit reaches the next one. */
    owner: string | null
    /** The saved text at the start, as the caller gave it. */
    value: string
    /**
     * The same text as the editor writes it. Only this one can be compared with what the editor gives back: `* x` comes
     * back as `- x`. Null until the editor is there.
     */
    saved: Promise<string> | null
    /** The kept texts that take the place of the value when the editor is there. */
    waiting: KeptText[]
    start: Start
    /**
     * The first text is an older version, and the user did not type since. It is then not a text of the user yet: a
     * leave puts it back as it was. After "Continue" or a save (`isAnswered`), a leave can save it.
     */
    isOlder: boolean
    isAnswered: boolean
    /** See `ContinuedText`. */
    isBlocked: boolean
    unreadable: string | null
    /** The last text that left the editor for a save. */
    leaving: KeptText | null
    /**
     * The handle of the editor for this edit. It is there a moment before the surface can show the editor, and it stays
     * while the page of the native editor starts again. A save reads from it in that time too.
     */
    handle: RichEditorHandle | null
    /** The copy of the text on the device. Null for a shared document, whose text the server has. */
    draft: EditDraft | null
    /** Where the user pressed. */
    at?: Point
    /** A save runs, or the edit ended. A second save then does nothing. */
    isSettled: boolean
}

/** The text of an open edit that goes on with a text of before. */
export interface ContinuedText {
    began: Began
    /** It is an older version, and the user did not answer its row. */
    isOlder: boolean
    /** It is not in the editor: the saved text is unreadable, and nothing can take its place. */
    isBlocked: boolean
    /** A text in the editor that nobody sent and nobody can edit. The user can only send, copy or drop it. */
    unreadable: string | null
}

interface Save {
    rules: SessionRules
    session: Session
    editor: RichEditorHandle
    /** The text, and the text that is no change. */
    reads: Promise<[string, string | null]>
    kept: KeptText
}

export type EditorSession = ReturnType<typeof createEditorSession>

const noPress = () => {}
const ownerNow = () => currentDb()?.key ?? null

/** The value of the surface is a text that nobody sent yet, and not a record. */
const isDraft = ({ onRelease, commitOnDisplace }: SessionRules) =>
    onRelease !== undefined && !commitOnDisplace

async function isEmpty(editor: RichEditorHandle): Promise<boolean> {
    const [text, html] = await Promise.all([editor.getText(), editor.getHTML()])
    return text.trim() === '' && !html.includes('<img')
}

const isUnreadableText = ({ html }: KeptText) => html !== null && isUnreadableHtml(html)

/**
 * The first texts that the editor can show in one document. An unreadable text is alone in its document. The ones behind
 * it come back later, each time that the box is empty.
 */
function shownTogether(texts: KeptText[]): KeptText[] {
    const at = texts.findIndex(isUnreadableText)
    return at === -1 ? texts : texts.slice(0, Math.max(at, 1))
}

const noFailure = (read: Promise<unknown>) => {
    // Another read of the same editor tells about the failure
    read.catch(() => {})
}

/** Each callback and each message is for the user who typed. */
function isOtherUser({ owner }: Session, surfaceId: SurfaceId): boolean {
    if (owner === ownerNow()) return false
    log.info('core.editor.lazy', 'the user changed during an edit or its save', { surfaceId })
    return true
}

/** The user typed nothing since the edit began with an older version, or the editor is gone and nobody knows. */
async function isOlderStill({ session: { start }, kept }: Save): Promise<boolean> {
    if (start.is !== 'unsaved') return false
    await kept.isRead
    return kept.html === null || kept.html === (await start.html)
}

/**
 * The edit of one surface. It is not in React state, because the text must be read in the same call in which another
 * surface takes the editor, and a render comes too late for that.
 *
 * `onContinue` gets the text of before that the open edit goes on with, and null when there is none.
 */
export function createEditorSession(
    onOpenChange: (isOpen: boolean) => void,
    onContinue: (text: ContinuedText | null) => void
) {
    let rules: SessionRules
    let lease: WarmEditorLease
    let session: Session | null = null
    /** The editor, only while this surface has it and can show it. */
    let editor: RichEditorHandle | null = null
    let isFocused = false
    let endPress = noPress
    /** The editor that a press waits for. It was asked for its text, so that a page that says nothing has an end. */
    let awaited: RichEditorHandle | null = null
    /** The page can stop and start again during the wait. */
    let isStoppedOnce = false
    /**
     * The editor had the focus in this edit, or the press ended before that: a message came, or the user went to another
     * input or left the app.
     */
    let isPressOver = false
    /** The input that had the focus after the press, until the press ends. */
    let inputAtPress: object | null = null
    /** For which editor and record a surface with `startOpen` began its edit. */
    let startedWith: WarmEditorLease['acquire'] | null = null

    /** The state after the surface lost the editor or gave it back. */
    function forgetEditor(isTold: boolean) {
        stopPress()
        editor = null
        if (!isFocused) return
        isFocused = false
        // The editor goes to another surface before the browser says that it lost the focus
        if (isTold) rules.editorOptions.onBlur?.()
    }

    /** Not for a surface that opens by itself: the user can be in another input while it waits for its editor. */
    function press(at?: Point) {
        if (!editor) {
            const endLast = endPress
            endPress = focusInput.wantForPress({
                isPageReady: lease.ready,
                onEnd: () => {
                    stopPress()
                    isPressOver = true
                },
            })
            endLast()
            // On iOS, the start of the press can take the focus from that input
            inputAtPress = focusInput.otherFocused()
            awaited = null
            isStoppedOnce = false
            isPressOver = false
        }
        open(at)
        watchPress()
    }

    function stopPress() {
        const end = endPress
        endPress = noPress
        awaited = null
        inputAtPress = null
        end()
    }

    /**
     * The user is in another input since the press, or since the editor had the focus. Android says it with the blur of
     * the hidden input. iOS has none, so the input of now is compared with the one of the press.
     */
    function isInOtherInput() {
        const other = focusInput.otherFocused()
        if (!other) return false
        return isPressOver || (endPress !== noPress && other !== inputAtPress)
    }

    /** The keys of the user go nowhere until the page is ready, so the user must hear of a page that does not answer. */
    function watchPress() {
        const from = session?.handle
        if (!from || editor || endPress === noPress || awaited === from) return
        awaited = from
        from.getHTML().catch(error => {
            if (awaited !== from || editor) return
            if (error instanceof EditorGoneError && !isStoppedOnce) {
                isStoppedOnce = true
                awaited = null
                watchPress()
                return
            }
            const hasLeft = isInOtherInput()
            stopPress()
            isPressOver = true
            if (hasLeft) return
            log.warn('core.editor.lazy', 'a press got no editor', {
                error,
                surfaceId: rules.surfaceId,
            })
            showErrorNotice({
                title: 'The editor is not ready',
                body: 'Try again in a moment.',
                operation: 'core.editor.lazy.open',
            })
        })
    }

    function open(at?: Point) {
        if (editor) {
            editor.focus(at ?? 'end')
            void fillEmptyBox(true)
            return
        }
        session ??= newSession()
        session.at = at
        // Always the saved text, also when a kept one takes its place: the editor must write both to compare them
        lease.acquire({ initialContent: session.value, contentFormat: rules.contentFormat })
        onOpenChange(true)
        if (session.isOlder) tellContinued(session)
    }

    function newSession(): Session {
        const { surfaceId, value, contentFormat, editorOptions } = rules
        const isReply = isDraft(rules)
        isPressOver = false
        const own: Session = {
            owner: ownerNow(),
            value,
            saved: null,
            waiting: [],
            start: { is: 'value' },
            isOlder: false,
            isAnswered: false,
            isBlocked: false,
            unreadable: null,
            leaving: null,
            handle: null,
            draft: null,
            isSettled: false,
        }
        // A shared document has its text from the server
        if (editorOptions.collab) return own
        const hasDraft = isReply && value.trim() !== ''
        const boxDraft = hasDraft ? draftToContinue(surfaceId, value) : null
        own.waiting = textsToShow(surfaceId, value, hasDraft)
        own.isOlder = own.waiting.at(-1)?.isOlder ?? boxDraft?.isOlder ?? false
        const onTyped = () => {
            if (!own.isOlder) return
            own.isOlder = false
            tellContinued(own)
        }
        own.draft = createEditDraft({ surfaceId, format: contentFormat, isReply, value, onTyped })
        if (boxDraft) own.draft.continueWith({ id: boxDraft.id, began: { value, written: null } })
        return own
    }

    function tellContinued(own: Session) {
        if (session !== own || !own.draft) return
        const { isBlocked, unreadable, isAnswered } = own
        const isOlder = own.isOlder && !isAnswered
        onContinue({ began: own.draft.began(), isOlder, isBlocked, unreadable })
    }

    /** The user took the text of the row, also when it is an older version. */
    function answer() {
        if (!session?.isOlder) return
        session.isAnswered = true
        tellContinued(session)
    }

    /**
     * Not when the editor or a kept text comes late, and the user types in another input now. A text that nobody can edit
     * never says that it has the focus, so the press ends here too.
     */
    function takeFocus(own: Session, from: RichEditorHandle) {
        if (from.isUnreadable() || isInOtherInput()) {
            stopPress()
            isPressOver = true
            return
        }
        from.focus(own.at ?? 'end')
    }

    /** The editor is there for the first time in this edit. */
    async function begin(own: Session, from: RichEditorHandle) {
        // Not the text of now: on native the user can type before the answer comes
        own.saved = from.readStart(rules.contentFormat).catch(() => own.value)
        takeFocus(own, from)
        try {
            await from.getHTML()
        } catch {
            // The editor library can replace the first editor that it made, and then this one is gone. On native the page
            // can stop, and `sync` begins again when it is back.
            own.saved = null
            if (session === own && editor && editor !== from) void begin(own, editor)
            return
        }
        await Promise.all(own.waiting.map(({ isRead }) => isRead))
        // Only an older text can go back to the one of before
        await Promise.all(own.waiting.map(({ isOlder, isLeft }) => isOlder && isLeft))
        if (session !== own || !editor) return
        // Nobody can change the saved text here, so a text of before does not take its place. The row shows it
        if (editor.isUnreadable()) {
            // On native, only now it is known
            takeFocus(own, editor)
            own.isBlocked = own.waiting.length > 0
            // The value of a box is no saved text
            own.unreadable = isDraft(rules) ? own.value : null
            if (own.isBlocked || own.unreadable !== null) tellContinued(own)
            return
        }
        const shown = await showKept(own, editor, waitingNow(own))
        // The caret is behind what the user typed in the meantime
        if (shown?.hasTyped === false && session === own && editor) takeFocus(own, editor)
        void startDraft(own, shown)
    }

    /**
     * The surface can move to another parent in one render. The edit before then still has the text when this one takes
     * it, and puts back the one of before. An empty result is a text that is saved, and the record has it soon.
     */
    function waitingNow({ waiting, value }: Session): KeptText[] {
        if (waiting.every(({ state }) => state !== 'done')) return waiting
        const now = textsToShow(rules.surfaceId, value, isDraft(rules) && value.trim() !== '')
        return now.length > 0 ? now : waiting
    }

    /** From now on the device gets each change. `shown` is the result of `showKept`. */
    async function startDraft(own: Session, shown: Replaced | null) {
        const { draft, start, saved } = own
        if (!draft || saved === null) return
        const written = await saved
        const olderHtml = own.isOlder && start.is === 'unsaved' ? await start.html : null
        if (session !== own || own.isSettled) return
        if (start.is === 'value') draft.start({ written, shown: written })
        else if (start.is === 'running') {
            // The other save writes this text, and the record has it soon
            const text = shown?.text ?? null
            const value = start.texts.at(-1)?.committed ?? undefined
            draft.start({ written: text ?? written, shown: text, value })
        } else if (isContinued(start.texts)) {
            draft.start({ written, shown: shown?.text ?? null, olderHtml })
            tellContinued(own)
        } else {
            draft.start({ written, shown: null })
            if (draft.writeNow()) removeStored(start.texts)
        }
    }

    /** The same edit goes on. The other texts are messages of a box, which are together in it now. */
    const isContinued = (texts: KeptText[]) => texts.length === 1 && !texts[0].isSent

    /** The save did not take the text, so it is in the edit again. */
    async function resumeDraft({ session: own, kept }: Save) {
        // Not its copies on the device: they stay until the next write works, and those of the box are of this edit again
        forgetText(kept)
        kept.olderCopies = []
        const written = await own.saved
        const isHere = session === own && !own.isSettled && written !== null
        if (isHere) own.draft?.start({ written, shown: null })
        if (isHere && own.draft?.writeNow() === false) return
        // The edit of a record writes over its copy. A message has a place of its own
        if (kept.isSent) removeStored([kept])
    }

    /** Null when the texts are empty, or when the editor did not show them. */
    async function showKept(
        own: Session,
        from: RichEditorHandle,
        waiting: KeptText[]
    ): Promise<Replaced | null> {
        const texts = shownTogether(waiting)
        const html = texts.map(text => text.html ?? '').join('')
        if (html === '') return null
        // Its HTML has the notice of the editor in it, and would come back as a text to edit
        const unreadable = isUnreadableText(texts[0]) ? (texts[0].text ?? undefined) : undefined
        const replaced = from.replaceStart(html, rules.contentFormat, unreadable)
        const before = own.start
        const isUnsaved = texts.some(({ state }) => state === 'unsaved')
        // In this call: each read that begins after it has the texts
        own.start = isUnsaved
            ? {
                  is: 'unsaved',
                  texts,
                  html: from.readStart('html').catch(() => html),
              }
            : {
                  is: 'running',
                  texts,
                  written: replaced.then(
                      ({ text }) => text,
                      () => null
                  ),
              }
        // Before `takeTexts`: the text is always in one of the two places
        if (isUnsaved && isContinued(texts)) own.draft?.continueWith(texts[0])
        takeTexts(texts)
        const { start } = own
        function putBack() {
            if (own.owner !== ownerNow()) return
            // Also when the surface lost the editor in the meantime: its save still runs, and must not end these texts
            if (own.start === start) own.start = before
            if (own.leaving) separateFrom(own.leaving, texts)
            putBackTexts(texts)
            restoreStored(texts[0].surfaceId)
            // The end of this edit must not remove the text that it did not show
            if (isUnsaved && isContinued(texts)) own.draft?.startNext(own.value)
        }
        try {
            const result = await replaced
            if (!result.isRefused) {
                if (unreadable !== undefined && isUnsaved) {
                    own.unreadable = unreadable
                    tellContinued(own)
                }
                return result
            }
            // The box is not empty now. They come back when it is, or in the next edit
            putBack()
        } catch (error) {
            log.warn('core.editor.lazy', 'the editor did not show a kept text', { error })
            putBack()
            // `sync` begins again with them when the page is back
            if (session === own && own.owner === ownerNow()) {
                Object.assign(own, { waiting, saved: null })
            }
        }
        return null
    }

    /**
     * Puts a message that did not go out back in its box. A text that the user typed since then stays. A refusal comes
     * at any time, so it does not take the focus from another input. A press on the box does (`isPressed`).
     */
    async function fillEmptyBox(isPressed: boolean) {
        const own = session
        const from = editor
        if (!own || !from || own.isSettled) return
        if (refusedTextsOf(rules.surfaceId).length === 0) return
        const { start } = own
        try {
            if (!(await isEmpty(from))) return
        } catch {
            // The editor is gone, and the text waits for the next edit
            return
        }
        if (session !== own || editor !== from || own.isSettled) return
        // Two refusals can come together. The first one filled the box, and its text must stay
        if (own.start !== start) return
        const refused = refusedTextsOf(rules.surfaceId)
        if (refused.length === 0) return
        const shown = await showKept(own, from, refused)
        if (shown?.hasTyped === false && editor === from && (isPressed || isFocused)) {
            from.focus('end')
        }
        if (shown) void startDraft(own, shown)
    }

    function end() {
        session?.draft?.end()
        session = null
        onContinue(null)
        forgetEditor(true)
        lease.release()
        if (!rules.startOpen) onOpenChange(false)
    }

    /**
     * Begins the read in this call: the surface can lose the editor after it (`isLast`). Null when the edit never had an
     * editor, so there is no text of the user.
     */
    function startSave(
        own: Session,
        { isSent, isLast }: { isSent: boolean; isLast: boolean }
    ): Save | null {
        const { handle: from } = own
        if (!from) return null
        // Before the read for the save, which makes its text the start
        const saved = own.saved ?? from.readStart(rules.contentFormat).catch(() => own.value)
        const texts = from.readToSave(rules.contentFormat, isLast)
        if (!texts) return null
        const { text, html } = texts
        const reads = Promise.all([text, own.start.is === 'running' ? own.start.written : saved])
        noFailure(reads)
        const kept = holdText({
            owner: own.owner,
            surfaceId: rules.surfaceId,
            html,
            text,
            isSent,
            value: rules.value,
            isShared: own.draft === null,
            isOlder: own.isOlder && !own.isAnswered,
            from: own.start.is === 'unsaved' ? own.start.texts : [],
            id: own.draft?.id(),
            began: own.draft?.began(),
        })
        own.leaving = kept
        return { rules, session: own, editor: from, reads, kept }
    }

    /** The text needs no save: the record has it, or another save writes it. `Start` has the reasons. */
    function isUnchanged({ start }: Session, text: string, noChange: string | null) {
        if (noChange === null || !isNoOpEdit(text, noChange)) return false
        return start.is !== 'running' || start.texts.every(({ state }) => state !== 'unsaved')
    }

    /** The surface did not lose the editor since the save began. */
    const isStillHere = (save: Save) =>
        session === save.session && save.session.handle === save.editor

    function noteFailure(error: unknown, { rules: { surfaceId } }: Save, isInEditor: boolean) {
        // A mutation of core has its own message
        if (isHandled(error)) return
        log.error('core.editor.lazy.save', error, { surfaceId })
        showErrorNotice({
            title: 'Your text is not saved',
            body: isInEditor
                ? 'It is still in the editor. Copy it, or try to save it again.'
                : 'Open it again to see your text, and then try to save it.',
            operation: 'core.editor.lazy.save',
        })
    }

    /** The device has one text of a record, so a draft that the edit did not show lost its copy to this save. */
    function endSaved(kept: KeptText) {
        releaseText(kept)
        restoreStored(kept.surfaceId)
    }

    /** The edit ended already, so the text must come back when the server refuses it. */
    async function followSave(result: Promise<unknown>, save: Save) {
        try {
            await result
            endSaved(save.kept)
        } catch (error) {
            if (isOtherUser(save.session, save.rules.surfaceId)) {
                forgetText(save.kept)
                return
            }
            markUnsaved(save.kept)
            noteFailure(error, save, false)
            if (save.rules.surfaceId === rules.surfaceId) void fillEmptyBox(false)
        }
    }

    /** Throws what `onCommit` throws in its call. */
    function commit(save: Save, text: string) {
        const { kept, session: own } = save
        const committed = text.trim()
        kept.committed = committed
        if (kept.isSent) kept.olderCopies = [...kept.olderCopies, ...(own.draft?.copies() ?? [])]
        // The page can stop while the save runs
        storeKeptText(kept)
        const result = save.rules.onCommit(committed)
        dropReplaced(textsOf(own.start))
        if (result) void followSave(result, save)
        else endSaved(kept)
    }

    /** The text, and the text that is no change. The kept text then has all that the device stores. */
    async function readsOf({ reads, kept }: Save) {
        const [text, noChange] = await reads
        await kept.isRead
        return { text, noChange }
    }

    /** True when the edit ended with no change. */
    async function submitText(save: Save): Promise<boolean> {
        const { rules: of, session: own, kept } = save
        const { text, noChange } = await readsOf(save)
        if (isOtherUser(own, of.surfaceId)) {
            forgetText(kept)
            return false
        }
        // The editor can write the same text in another form, and that must not replace the record
        const isSkipped = !isDraft(of) && isUnchanged(own, text, noChange)
        if (isSkipped) {
            own.draft?.remove()
            releaseText(kept)
        } else commit(save, text)
        return isSkipped
    }

    async function submitWith(save: Save) {
        const { rules: of, session: own, editor: from, kept } = save
        own.isSettled = true
        let isSkipped: boolean
        try {
            isSkipped = await submitText(save)
        } catch (error) {
            own.isSettled = false
            const isInEditor = isStillHere(save)
            if (isInEditor) void resumeDraft(save)
            else markUnsaved(kept)
            if (!isOtherUser(own, of.surfaceId)) noteFailure(error, save, isInEditor)
            return
        }
        // Another surface took the editor in the meantime, or `onCommit` closed this one
        if (!isStillHere(save) || own.owner !== ownerNow()) return
        if (isSkipped && of.stayOpenOnCommit && !of.onCancel) {
            // A box with no text to send stays as it is
            own.isSettled = false
            void resumeDraft(save)
            return
        }
        if (!isSkipped && of.stayOpenOnCommit) {
            // What the user typed since the read is for the next message
            const emptied = from.replaceStart('', of.contentFormat)
            Object.assign(own, { value: rules.value, waiting: [], isSettled: false })
            Object.assign(own, { isOlder: false, isAnswered: false, unreadable: null })
            own.saved = Promise.resolve('')
            own.start = { is: 'value' }
            own.draft?.startNext(rules.value)
            onContinue(null)
            // Not before the box is empty: the message would be a draft again
            const next = async () => {
                await startDraft(own, null)
                // A message of before, whose place this text had
                await fillEmptyBox(false)
            }
            void emptied.then(next, next)
            return
        }
        end()
        if (isSkipped) of.onCancel?.()
    }

    /** The surface loses the editor with a text that nobody saved. */
    async function saveOnLeave(save: Save, reason: LeaveReason) {
        const { rules: of, session: own, kept } = save
        const { surfaceId, commitOnDisplace, onRelease } = of
        const canGoBack = own.isOlder && !(own.isAnswered && commitOnDisplace)
        if (canGoBack && (await isOlderStill(save)) && !isOtherUser(own, surfaceId)) {
            // As it was, with its mark and its copy on the device
            forgetText(kept)
            putBackTexts(textsOf(own.start))
            if (commitOnDisplace && reason === 'displaced') of.onCancel?.()
            return
        }
        kept.isOlder = false
        try {
            const { text, noChange } = await readsOf(save)
            if (isOtherUser(own, surfaceId)) {
                forgetText(kept)
                return
            }
            if (isUnchanged(own, text, noChange)) {
                releaseText(kept)
                // The owner of a surface that goes away knows that the edit ended, and can show another one already
                if (commitOnDisplace && reason === 'displaced') of.onCancel?.()
            } else if (commitOnDisplace) commit(save, text)
            else if (onRelease) {
                // The owner dropped the surface for good, and would keep the text again here
                if (!own.draft?.isDropped()) onRelease(text)
                releaseText(kept)
            } else {
                dropReplaced(textsOf(own.start))
                markUnsaved(kept)
            }
        } catch (error) {
            markUnsaved(kept)
            if (isOtherUser(own, surfaceId)) return
            if (commitOnDisplace) noteFailure(error, save, false)
            else log.error('core.editor.lazy.release', error, { surfaceId })
        }
    }

    async function leaveWith(own: Session, reason: LeaveReason) {
        const { surfaceId, commitOnDisplace, onRelease, editorOptions } = rules
        // `submit` took the text already, or the owner dropped the surface for good
        if (own.isSettled || own.draft?.isDropped()) return
        // For the case that the page stops during the read
        own.draft?.writeNow()
        if (isOtherUser(own, surfaceId)) return
        // A shared document has each character already
        if (editorOptions.collab && !onRelease && !commitOnDisplace) return
        const save = startSave(own, { isSent: false, isLast: true })
        own.draft?.stop()
        if (!save) return
        // The next edit waits for it, so an error of the owner must not stop that one
        save.kept.isLeft = saveOnLeave(save, reason).catch(error =>
            log.error('core.editor.lazy.leave', error, { surfaceId })
        )
        await save.kept.isLeft
    }

    /** After a new connection of the same person: the memory is empty, and the device has the text of this edit. */
    function takeOver({ owner }: Session) {
        if (owner === ownerNow()) return
        loadKeptTexts(rules.surfaceId)
        if (isDraft(rules)) loadDraft(rules.surfaceId)
    }

    /**
     * What goes away: `typed`: the text of this edit. `continued`: also the text that it went on with, and the saved text
     * takes its place. `all`: also a message that the server refused, which comes back after the other two.
     */
    function drop(what: 'typed' | 'continued' | 'all') {
        const { onCancel, surfaceId } = rules
        const own = session
        // Only the text of this edit goes away. After a `submit`, the save has these texts in its own.
        if (own && !own.isSettled && own.owner === ownerNow()) {
            own.draft?.remove()
            // A text of the device is the text of this edit. One that the server refused in this page comes back.
            const isBack = ({ isSent, isFromDevice }: KeptText) =>
                what !== 'all' && (isSent || !(isFromDevice || what === 'continued'))
            if (what === 'all') for (const text of textsOf(own.start)) releaseText(text)
            if (own.start.is === 'unsaved') putBackTexts(own.start.texts.filter(isBack))
            restoreStored(surfaceId)
        }
        end()
        onCancel?.()
    }

    return {
        /** The state of the last render. An effect calls it, so that a cleanup before it still has the old one. */
        sync(nextRules: SessionRules, nextLease: WarmEditorLease) {
            rules = nextRules
            lease = nextLease
            editor = session && nextLease.result ? nextLease.result.editor : null
            if (session && nextLease.handle) {
                session.handle = nextLease.handle
                session.draft?.follow(nextLease.handle)
            }
            // Before a surface with `startOpen` shows it
            if (!isDraft(rules)) dropSavedTexts(rules.surfaceId, rules.value)
            // `acquire` is another function for another record or another user, and also when the provider comes later
            if (rules.startOpen && startedWith !== lease.acquire) {
                startedWith = lease.acquire
                open(rules.openAt)
            }
            if (session && editor && session.saved === null) void begin(session, editor)
            watchPress()
        },
        open: press,
        /** "Continue" of a row. A press on the edit button does not answer it. */
        goOn() {
            press()
            answer()
        },
        submit() {
            if (session?.isSettled) return
            // Who presses Save takes the text that is there
            answer()
            const isSent = rules.stayOpenOnCommit || isDraft(rules)
            // For the case that the page stops during the read
            session?.draft?.writeNow()
            const save = session && startSave(session, { isSent, isLast: false })
            if (save) {
                save.session.draft?.pause()
                void submitWith(save)
                return
            }
            // An empty text here would replace the text of the record
            log.warn('core.editor.lazy', 'a save with no editor', { surfaceId: rules.surfaceId })
            if (!session) return
            showErrorNotice({
                title: 'The editor is not ready',
                body: 'Nothing is saved. Try again in a moment.',
                operation: 'core.editor.lazy.save',
            })
        },
        cancel: () => drop('typed'),
        /** The user takes the saved text in place of the one that this edit went on with. */
        takeSaved: () => drop('continued'),
        /** The user drops a message that did not go out, and that nobody can edit. */
        discard: () => drop('all'),
        /** The surface still has the editor in this call, and not after it. So each read of the text begins here. */
        leave(reason: LeaveReason) {
            const own = session
            if (own) {
                void leaveWith(own, reason).finally(() => own.draft?.end())
                own.draft?.stop()
                takeOver(own)
            }
            session = null
            onContinue(null)
            if (reason === 'unmounted') startedWith = null
            forgetEditor(own?.owner === ownerNow())
            if (!rules.startOpen) onOpenChange(false)
        },
        noteFocus(hasFocus: boolean) {
            isFocused = hasFocus
            if (!hasFocus) return
            stopPress()
            isPressOver = true
        },
        /** Not only an open session: the surface also has an editor to type in. */
        isEditing: () => editor !== null,
    }
}
