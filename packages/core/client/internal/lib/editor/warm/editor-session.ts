import { isNoOpEdit } from '@tinycld/core/client/internal/lib/editor/commit-policy'
import type {
    Replaced,
    RichEditorHandle,
} from '@tinycld/core/client/internal/lib/editor/rich/handle'
import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { isHandled } from '@tinycld/core/client/internal/lib/handled-errors'
import { currentDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import type { Began } from './draft-storage'
import { loadDraft } from './draft-store'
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
    setShowsOlder,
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
    /** Texts that nobody saved. The value is no change, and the same texts are one. A cancel puts them back. */
    | { is: 'unsaved'; texts: KeptText[] }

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

interface Save {
    rules: SessionRules
    session: Session
    editor: RichEditorHandle
    /** The text, and the text that is no change. */
    reads: Promise<[string, string | null]>
    kept: KeptText
}

export type EditorSession = ReturnType<typeof createEditorSession>

const ownerNow = () => currentDb()?.key ?? null

/** The value of the surface is a text that nobody sent yet, and not a record. */
const isDraft = ({ onRelease, commitOnDisplace }: SessionRules) =>
    onRelease !== undefined && !commitOnDisplace

async function isEmpty(editor: RichEditorHandle): Promise<boolean> {
    const [text, html] = await Promise.all([editor.getText(), editor.getHTML()])
    return text.trim() === '' && !html.includes('<img')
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

/** The edit began with these texts and has them as its own now, so the device needs no second copy. */
function removeShown({ session: { start }, kept }: Save) {
    if (start.is === 'unsaved') removeStored(start.texts.filter(({ id }) => id !== kept.id))
}

/**
 * The edit of one surface. It is not in React state, because the text must be read in the same call in which another
 * surface takes the editor, and a render comes too late for that.
 *
 * `onContinue` gets the start of the edit whose text goes on, and null when no such edit is open.
 */
export function createEditorSession(
    onOpenChange: (isOpen: boolean) => void,
    onContinue: (began: Began | null) => void
) {
    let rules: SessionRules
    let lease: WarmEditorLease
    let session: Session | null = null
    /** The editor, only while this surface has it and can show it. */
    let editor: RichEditorHandle | null = null
    let isFocused = false
    /** For which editor and record a surface with `startOpen` began its edit. */
    let startedWith: WarmEditorLease['acquire'] | null = null

    /** The state after the surface lost the editor or gave it back. */
    function forgetEditor(isTold: boolean) {
        editor = null
        if (!isFocused) return
        isFocused = false
        // The editor goes to another surface before the browser says that it lost the focus
        if (isTold) rules.editorOptions.onBlur?.()
    }

    function open(at?: Point) {
        if (editor) {
            editor.focus(at ?? 'end')
            void fillEmptyBox(true)
            return
        }
        const { surfaceId, value, contentFormat, editorOptions } = rules
        const hasDraft = isDraft(rules) && value.trim() !== ''
        session ??= {
            owner: ownerNow(),
            value,
            saved: null,
            // A shared document has its text from the server
            waiting: editorOptions.collab ? [] : textsToShow(surfaceId, value, hasDraft),
            start: { is: 'value' },
            handle: null,
            draft: editorOptions.collab
                ? null
                : createEditDraft({
                      surfaceId,
                      format: contentFormat,
                      isReply: isDraft(rules),
                      value,
                  }),
            isSettled: false,
        }
        session.at = at
        // Always the saved text, also when a kept one takes its place: the editor must write both to compare them
        lease.acquire({ initialContent: session.value, contentFormat })
        onOpenChange(true)
    }

    /** The editor is there for the first time in this edit. */
    async function begin(own: Session, from: RichEditorHandle) {
        // Not the text of now: on native the user can type before the answer comes
        own.saved = from.readStart(rules.contentFormat).catch(() => own.value)
        from.focus(own.at ?? 'end')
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
        if (session !== own || !editor) return
        const shown = await showKept(own, editor, own.waiting)
        // The caret is behind what the user typed in the meantime
        if (shown?.hasTyped === false && session === own) editor?.focus(own.at ?? 'end')
        await startDraft(own, shown)
        // Nobody pressed "Continue" on the row here, so the user does not know that the text is older
        const isOlder = rules.startOpen && shown !== null && own.waiting.some(text => text.isOlder)
        if (isOlder && session === own) setShowsOlder(rules.surfaceId, true)
    }

    /** From now on the device gets each change. `shown` is the result of `showKept`. */
    async function startDraft(own: Session, shown: Replaced | null) {
        const { draft, start, saved } = own
        if (!draft || saved === null) return
        const written = await saved
        if (session !== own || own.isSettled) return
        if (start.is === 'value') draft.start({ written, shown: written })
        else if (start.is === 'running') {
            // The other save writes this text, and the record has it soon
            const text = shown?.text ?? null
            const value = start.texts.at(-1)?.committed ?? undefined
            draft.start({ written: text ?? written, shown: text, value })
        } else if (isContinued(start.texts)) {
            draft.start({ written, shown: shown?.text ?? null })
            onContinue(draft.began())
        } else {
            draft.start({ written, shown: null })
            if (draft.writeNow()) removeStored(start.texts)
        }
    }

    /** The edit of a record goes on. The other texts are messages of a box, which are together in it now. */
    const isContinued = (texts: KeptText[]) =>
        !isDraft(rules) && texts.length === 1 && !texts[0].isSent

    /** The save did not take the text, so it is in the edit again. */
    async function resumeDraft({ session: own, kept }: Save) {
        // Not its copies on the device: they stay until the next write works, and those of the box are of this edit again
        forgetText(kept)
        kept.boxCopies = []
        const written = await own.saved
        const isHere = session === own && !own.isSettled && written !== null
        if (isHere) own.draft?.start({ written, shown: null })
        if (isHere && own.draft?.writeNow() === false) return
        // The edit of a record writes over its copy. A message has a place of its own
        if (kept.isSent) removeStored([kept])
    }

    /** Null when the texts are empty, or when the editor could not show them. */
    async function showKept(
        own: Session,
        from: RichEditorHandle,
        texts: KeptText[]
    ): Promise<Replaced | null> {
        const html = texts.map(text => text.html ?? '').join('')
        if (html === '') return null
        const replaced = from.replaceStart(html, rules.contentFormat)
        const before = own.start
        const isUnsaved = texts.some(({ state }) => state === 'unsaved')
        // In this call: each read that begins after it has the texts
        own.start = isUnsaved
            ? { is: 'unsaved', texts }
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
        try {
            return await replaced
        } catch (error) {
            log.warn('core.editor.lazy', 'the editor did not show a kept text', { error })
            if (own.owner !== ownerNow()) return null
            putBackTexts(texts)
            // The end of this edit must not remove the text that it did not show
            own.draft?.startNext(own.value)
            // `sync` begins again with them when the page is back
            if (session === own) Object.assign(own, { start: before, waiting: texts, saved: null })
            return null
        }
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
        try {
            if (!(await isEmpty(from))) return
        } catch {
            // The editor is gone, and the text waits for the next edit
            return
        }
        if (session !== own || editor !== from || own.isSettled) return
        // Again: another call can have shown them in the meantime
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
        setShowsOlder(rules.surfaceId, false)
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
            isSent,
            value: rules.value,
            isShared: own.draft === null,
            id: own.draft?.id(),
            began: own.draft?.began(),
        })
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

    /** The edit ended already, so the text must come back when the server refuses it. */
    async function followSave(result: Promise<unknown>, save: Save) {
        try {
            await result
            releaseText(save.kept)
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
        const committed = text.trim()
        save.kept.committed = committed
        if (save.kept.isSent) save.kept.boxCopies = save.session.draft?.copies() ?? []
        // The page can stop while the save runs
        storeKeptText(save.kept)
        const result = save.rules.onCommit(committed)
        removeShown(save)
        dropReplaced(textsOf(save.session.start))
        if (result) void followSave(result, save)
        else releaseText(save.kept)
    }

    /** The text, and the text that is no change. The kept text then has all that the device stores. */
    async function readsOf({ reads, kept }: Save) {
        const [text, noChange] = await reads
        await kept.isRead
        kept.text = text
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
        // A caller with no `onCancel` hears of an unchanged text too, but it must not replace a newer record
        const isSkipped =
            !isDraft(of) &&
            (of.onCancel !== undefined || of.value !== own.value) &&
            isUnchanged(own, text, noChange)
        if (isSkipped) {
            own.draft?.remove()
            removeShown(save)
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
        if (!isSkipped && of.stayOpenOnCommit) {
            // What the user typed since the read is for the next message
            const emptied = from.replaceStart('', of.contentFormat)
            Object.assign(own, { value: rules.value, waiting: [], isSettled: false })
            own.saved = Promise.resolve('')
            own.start = { is: 'value' }
            own.draft?.startNext(rules.value)
            onContinue(null)
            setShowsOlder(of.surfaceId, false)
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
        try {
            const { text, noChange } = await readsOf(save)
            if (isOtherUser(own, surfaceId)) {
                forgetText(kept)
                return
            }
            if (isUnchanged(own, text, noChange)) {
                removeShown(save)
                releaseText(kept)
                // The owner of a surface that goes away knows that the edit ended, and can show another one already
                if (commitOnDisplace && reason === 'displaced') of.onCancel?.()
            } else if (commitOnDisplace) commit(save, text)
            else if (onRelease) {
                // The owner dropped the surface for good, and would keep the text again here
                if (!own.draft?.isDropped()) onRelease(text)
                removeShown(save)
                releaseText(kept)
            } else {
                removeShown(save)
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
        if (save) await saveOnLeave(save, reason)
    }

    /** After a new connection of the same person: the memory is empty, and the device has the text of this edit. */
    function takeOver({ owner }: Session) {
        if (owner === ownerNow()) return
        loadKeptTexts(rules.surfaceId)
        if (isDraft(rules)) loadDraft(rules.surfaceId)
    }

    /** `isSavedText`: the saved text takes the place of a text that the edit went on with. */
    function drop(isSavedText: boolean) {
        const { onCancel, surfaceId } = rules
        const own = session
        // Only the text of this edit goes away. After a `submit`, the save has these texts in its own.
        if (own && !own.isSettled && own.owner === ownerNow()) {
            own.draft?.remove()
            // A text of the device is the text of this edit. One that the server refused in this page comes back.
            const isBack = ({ isSent, isFromDevice }: KeptText) =>
                isSent || !(isFromDevice || isSavedText)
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
        },
        open,
        submit() {
            if (session?.isSettled) return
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
        cancel: () => drop(false),
        /** The user takes the saved text in place of the one that this edit went on with. */
        takeSaved: () => drop(true),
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
            // A box still has its older text, and so its row
            if (own && !isDraft(rules)) setShowsOlder(rules.surfaceId, false)
            if (reason === 'unmounted') startedWith = null
            forgetEditor(own?.owner === ownerNow())
            if (!rules.startOpen) onOpenChange(false)
        },
        noteFocus(hasFocus: boolean) {
            isFocused = hasFocus
        },
        /** Not only an open session: the surface also has an editor to type in. */
        isEditing: () => editor !== null,
    }
}
