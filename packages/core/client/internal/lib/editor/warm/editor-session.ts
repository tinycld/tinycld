import { isNoOpEdit } from '@tinycld/core/client/internal/lib/editor/commit-policy'
import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { isHandled } from '@tinycld/core/client/internal/lib/handled-errors'
import { currentDb } from '@tinycld/core/client/lib/data'
import type { EditorHandle } from '@tinycld/core/client/lib/editor/types'
import { log } from '@tinycld/core/client/lib/logger'
import {
    dropOlder,
    holdText,
    type KeptText,
    markUnsaved,
    refusedTextsOf,
    releaseText,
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
    onCommit: ((content: string) => void) | ((content: string) => Promise<unknown>)
    onCancel?: () => void
    onRelease?: (content: string) => void
}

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
    /** The kept texts that it shows in place of the saved one, and how the editor writes them. */
    kept: KeptText[]
    shown: Promise<string> | null
    /** Where the user pressed. */
    at?: Point
    /** A save runs, or the edit ended. A second save then does nothing. */
    isSettled: boolean
}

interface Save {
    rules: SessionRules
    session: Session
    editor: EditorHandle
    /** The text, the saved one and the shown one. */
    reads: Promise<[string, string, string | null]>
    kept: KeptText
}

export type EditorSession = ReturnType<typeof createEditorSession>

const ownerNow = () => currentDb()?.key ?? null

/** The value of the surface is a text that nobody sent yet, and not a record. */
const isDraft = ({ onRelease, commitOnDisplace }: SessionRules) =>
    onRelease !== undefined && !commitOnDisplace

async function readText(editor: EditorHandle, format: 'markdown' | 'html'): Promise<string> {
    if (format === 'html') return editor.getHTML()
    if (!editor.getMarkdown) throw new Error('the editor has no Markdown')
    return editor.getMarkdown()
}

async function isEmpty(editor: EditorHandle): Promise<boolean> {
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

/**
 * The edit of one surface. It is not in React state, because the text must be read in the same call in which another
 * surface takes the editor, and a render comes too late for that.
 */
export function createEditorSession(onOpenChange: (isOpen: boolean) => void) {
    let rules: SessionRules
    let lease: WarmEditorLease
    let session: Session | null = null
    /** The editor, only while this surface has it. */
    let editor: EditorHandle | null = null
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
            void fillEmptyBox()
            return
        }
        const { surfaceId, value, contentFormat, editorOptions } = rules
        const hasDraft = isDraft(rules) && value.trim() !== ''
        session ??= {
            owner: ownerNow(),
            value,
            saved: null,
            // A shared document has its text from the server
            kept: editorOptions.collab ? [] : textsToShow(surfaceId, hasDraft),
            shown: null,
            isSettled: false,
        }
        session.at = at
        // Always the saved text, also when a kept one takes its place: the editor must write both to compare them
        lease.acquire({ initialContent: session.value, contentFormat })
        onOpenChange(true)
    }

    /** The editor is there for the first time in this edit. */
    async function begin(own: Session, from: EditorHandle) {
        own.saved = readText(from, rules.contentFormat).catch(() => own.value)
        from.focus(own.at ?? 'end')
        try {
            await from.getHTML()
        } catch {
            // The editor library can replace the first editor that it made, and then this one is gone
            own.saved = null
            if (session === own && editor && editor !== from) void begin(own, editor)
            return
        }
        await Promise.all(own.kept.map(({ isRead }) => isRead))
        if (session === own && editor) showKept(own, editor)
    }

    function showKept(own: Session, from: EditorHandle) {
        const html = own.kept.map(text => text.html ?? '').join('')
        if (html === '') return
        from.setContent(html)
        own.shown = readText(from, rules.contentFormat)
        noFailure(own.shown)
        takeTexts(own.kept)
        from.focus(own.at ?? 'end')
    }

    /** Puts a message that did not go out back in its box. A text that the user typed since then stays. */
    async function fillEmptyBox() {
        const own = session
        const from = editor
        const refused = refusedTextsOf(rules.surfaceId)
        if (!own || !from || own.isSettled || refused.length === 0) return
        try {
            if (!(await isEmpty(from))) return
        } catch {
            // The editor is gone, and the text waits for the next edit
            return
        }
        if (session !== own || editor !== from || own.isSettled) return
        Object.assign(own, { kept: refused, at: undefined })
        showKept(own, from)
    }

    function end() {
        session = null
        forgetEditor(true)
        lease.release()
        if (!rules.startOpen) onOpenChange(false)
    }

    /** Reads the text in this call: the editor can be gone after it. */
    function startSave(own: Session, from: EditorHandle, isSent: boolean): Save {
        const text = readText(from, rules.contentFormat)
        const saved = own.saved ?? Promise.resolve(own.value)
        const reads = Promise.all([text, saved, own.shown?.catch(() => null) ?? null])
        noFailure(reads)
        const kept = holdText({
            owner: own.owner,
            surfaceId: rules.surfaceId,
            html: from.getHTML(),
            isSent,
        })
        return { rules, session: own, editor: from, reads, kept }
    }

    /** The text is the saved one, or one that another save takes care of. */
    function isUnchanged(own: Session, text: string, saved: string, shown: string | null) {
        if (isNoOpEdit(text, saved)) return true
        const isSafe = own.kept.every(({ state }) => state !== 'unsaved')
        return isSafe && shown !== null && isNoOpEdit(text, shown)
    }

    /** The surface did not lose the editor since the save began. */
    const isStillHere = (save: Save) => session === save.session && editor === save.editor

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
                releaseText(save.kept)
                return
            }
            markUnsaved(save.kept)
            noteFailure(error, save, false)
            if (save.rules.surfaceId === rules.surfaceId) void fillEmptyBox()
        }
    }

    /** Throws what `onCommit` throws in its call. */
    function commit(save: Save, text: string) {
        const result = save.rules.onCommit(text.trim())
        dropOlder(save.kept)
        if (result) void followSave(result, save)
        else releaseText(save.kept)
    }

    /** True when the edit ended with no change. */
    async function submitText(save: Save): Promise<boolean> {
        const { rules: of, session: own, kept } = save
        const [text, saved, shown] = await save.reads
        if (isOtherUser(own, of.surfaceId)) {
            releaseText(kept)
            return false
        }
        // A caller with no `onCancel` hears of an unchanged text too, but it must not replace a newer record
        const isSkipped =
            !isDraft(of) &&
            (of.onCancel !== undefined || of.value !== own.value) &&
            isUnchanged(own, text, saved, shown)
        if (isSkipped) releaseText(kept)
        else commit(save, text)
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
            if (isInEditor) releaseText(kept)
            else markUnsaved(kept)
            if (!isOtherUser(own, of.surfaceId)) noteFailure(error, save, isInEditor)
            return
        }
        // Another surface took the editor in the meantime, or `onCommit` closed this one
        if (!isStillHere(save) || own.owner !== ownerNow()) return
        if (!isSkipped && of.stayOpenOnCommit) {
            from.clear()
            Object.assign(own, { value: rules.value, kept: [], shown: null, isSettled: false })
            own.saved = Promise.resolve('')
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
            const [text, saved, shown] = await save.reads
            if (isOtherUser(own, surfaceId)) {
                releaseText(kept)
                return
            }
            if (isUnchanged(own, text, saved, shown)) {
                releaseText(kept)
                // The owner of a surface that goes away knows that the edit ended, and can show another one already
                if (commitOnDisplace && reason === 'displaced') of.onCancel?.()
            } else if (commitOnDisplace) commit(save, text)
            else if (onRelease) {
                onRelease(text)
                releaseText(kept)
            } else {
                dropOlder(kept)
                markUnsaved(kept)
            }
        } catch (error) {
            markUnsaved(kept)
            if (isOtherUser(own, surfaceId)) return
            if (commitOnDisplace) noteFailure(error, save, false)
            else log.error('core.editor.lazy.release', error, { surfaceId })
        }
    }

    function leaveWith(own: Session, from: EditorHandle, reason: LeaveReason) {
        const { surfaceId, commitOnDisplace, onRelease, editorOptions } = rules
        // `submit` took the text already
        if (own.isSettled || isOtherUser(own, surfaceId)) return
        // A shared document has each character already
        if (editorOptions.collab && !onRelease && !commitOnDisplace) return
        void saveOnLeave(startSave(own, from, false), reason)
    }

    return {
        /** The state of the last render. An effect calls it, so that a cleanup before it still has the old one. */
        sync(nextRules: SessionRules, nextLease: WarmEditorLease) {
            rules = nextRules
            lease = nextLease
            editor = session && nextLease.result ? nextLease.result.editor : null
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
            if (!session || !editor) {
                // An empty text here would replace the text of the record
                log.warn('core.editor.lazy', 'a save with no editor', {
                    surfaceId: rules.surfaceId,
                })
                return
            }
            const isSent = rules.stayOpenOnCommit || isDraft(rules)
            void submitWith(startSave(session, editor, isSent))
        },
        cancel() {
            const { onCancel } = rules
            for (const text of session?.kept ?? []) if (text.state === 'unsaved') releaseText(text)
            end()
            onCancel?.()
        },
        /** The surface still has the editor in this call, and not after it. So each read of the text begins here. */
        leave(reason: LeaveReason) {
            const own = session
            if (own && editor) leaveWith(own, editor, reason)
            session = null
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
