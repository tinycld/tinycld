import { isNoOpEdit } from '@tinycld/core/client/internal/lib/editor/commit-policy'
import type { UseRichEditorOptions } from '@tinycld/core/client/internal/lib/editor/rich/options'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { currentDb } from '@tinycld/core/client/lib/data'
import type { EditorHandle } from '@tinycld/core/client/lib/editor/types'
import type { SurfaceId } from '@tinycld/core/client/lib/editor/warm/warm-editor-store'
import { log } from '@tinycld/core/client/lib/logger'
import type { LeaveReason, WarmEditorLease } from './types'
import { dropUnsavedText, keepUnsavedText, unsavedTextOf } from './unsaved-text-store'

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
    onCommit: (content: string) => void
    onCancel?: () => void
    onRelease?: (content: string) => void
}

/** One edit, from the press to the save. */
interface Session {
    /** The user who types. A late text must not reach the next one. */
    owner: string | null
    /** The saved text at the start. An update of the record in the meantime does not change what counts as an edit. */
    baseline: string
    /** A save runs, or the session ended. A second save then does nothing. */
    isSettled: boolean
    /** The text of a surface that lost the editor while its save ran, for the case that the save fails. */
    rescue: Promise<string> | null
}

interface Save {
    rules: SessionRules
    session: Session
    editor: EditorHandle
    text: Promise<string>
}

export type EditorSession = ReturnType<typeof createEditorSession>

async function readText(editor: EditorHandle, format: 'markdown' | 'html'): Promise<string> {
    if (format === 'html') return editor.getHTML()
    if (!editor.getMarkdown) throw new Error('the editor has no Markdown')
    return editor.getMarkdown()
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
    let pressed: Point | undefined
    let isFocused = false
    let focusedGeneration: number | null = null
    /** For which editor and record a surface with `startOpen` began its edit. */
    let startedWith: WarmEditorLease['acquire'] | null = null

    const ownerNow = () => currentDb()?.key ?? null

    /** The state after the surface lost the editor or gave it back. */
    function forgetEditor() {
        editor = null
        focusedGeneration = null
        if (!isFocused) return
        isFocused = false
        // The editor goes to another surface before the browser says that it lost the focus
        rules.editorOptions.onBlur?.()
    }

    function open(at?: Point) {
        pressed = at
        if (editor) {
            editor.focus(at ?? 'end')
            return
        }
        const { surfaceId, value, contentFormat } = rules
        session ??= { owner: ownerNow(), baseline: value, isSettled: false, rescue: null }
        const unsaved = unsavedTextOf(surfaceId)
        lease.acquire(
            unsaved === null
                ? { initialContent: value, contentFormat }
                : { initialContent: unsaved, contentFormat: 'html' }
        )
        onOpenChange(true)
    }

    function end() {
        session = null
        forgetEditor()
        lease.release()
        if (!rules.startOpen) onOpenChange(false)
    }

    /** The surface did not lose the editor since the save began. */
    const isStillHere = (save: Save) => session === save.session && editor === save.editor

    function noteFailure(error: unknown, save: Save) {
        log.error('core.editor.lazy.save', error, { surfaceId: save.rules.surfaceId })
        showErrorNotice({
            title: 'Your text is not saved',
            body: isStillHere(save)
                ? 'It is still in the editor. Copy it, or try to save it again.'
                : 'Open it again to see your text, and then try to save it.',
            operation: 'core.editor.lazy.save',
        })
    }

    async function commit(save: Save, skipsNoOp: boolean) {
        const { rules: of, session: own, text } = save
        try {
            const content = (await text).trim()
            const isCancel = skipsNoOp && isNoOpEdit(content, own.baseline)
            if (!isCancel) of.onCommit(content)
            // Another user can be there now, with a text of the same surface
            if (own.owner === ownerNow()) dropUnsavedText(of.surfaceId)
            return isCancel ? 'cancelled' : 'saved'
        } catch (error) {
            noteFailure(error, save)
            return 'failed'
        }
    }

    async function keep({ surfaceId }: SessionRules, { owner }: Session, html: Promise<string>) {
        try {
            keepUnsavedText(owner, surfaceId, await html)
        } catch (error) {
            log.error('core.editor.lazy.keep', error, { surfaceId })
        }
    }

    async function submitWith(save: Save) {
        const { rules: of, session: own, editor: from } = save
        own.isSettled = true
        const result = await commit(save, of.onCancel !== undefined)
        if (result === 'failed') {
            own.isSettled = false
            if (own.rescue) await keep(of, own, own.rescue)
            return
        }
        // Another surface took the editor in the meantime, or `onCommit` closed this one
        if (!isStillHere(save)) return
        if (result === 'saved' && of.stayOpenOnCommit) {
            from.clear()
            own.baseline = ''
            own.isSettled = false
            return
        }
        end()
        if (result === 'cancelled') of.onCancel?.()
    }

    /** The surface loses the editor with a text that nobody saved. */
    async function saveOnLeave(save: Save, html: Promise<string>, reason: LeaveReason) {
        const { rules: of, session: own, text } = save
        if (of.commitOnDisplace) {
            // The user did not ask for this save, so an unchanged text never replaces a newer one of another person
            const result = await commit(save, true)
            if (result === 'failed') await keep(of, own, html)
            // The owner of a surface that goes away knows that the edit ended, and can show another one already
            if (result === 'cancelled' && reason === 'displaced') of.onCancel?.()
            return
        }
        // A shared document has each character already
        if (of.editorOptions.collab && !of.onRelease) return
        try {
            const content = await text
            of.onRelease?.(content)
            const isKept = !of.onRelease && !isNoOpEdit(content, own.baseline)
            if (isKept) await keep(of, own, html)
            else if (own.owner === ownerNow()) dropUnsavedText(of.surfaceId)
        } catch (error) {
            log.error('core.editor.lazy.release', error, { surfaceId: of.surfaceId })
            await keep(of, own, html)
        }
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
            if (!editor || focusedGeneration === nextLease.generation) return
            // One time for each start: the editor puts the caret back itself when it is built again
            focusedGeneration = nextLease.generation
            editor.focus(pressed ?? 'end')
            pressed = undefined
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
            const text = readText(editor, rules.contentFormat)
            void submitWith({ rules, session, editor, text })
        },
        cancel() {
            const { onCancel, surfaceId } = rules
            dropUnsavedText(surfaceId)
            end()
            onCancel?.()
        },
        /** The surface still has the editor in this call, and not after it. So each read of the text begins here. */
        leave(reason: LeaveReason) {
            const own = session
            const from = editor
            if (own && from) {
                const html = from.getHTML()
                // Most of the time nobody needs it, and then nobody waits for its error
                html.catch(() => {})
                if (own.isSettled) own.rescue = html
                else {
                    const text = readText(from, rules.contentFormat)
                    void saveOnLeave({ rules, session: own, editor: from, text }, html, reason)
                }
            }
            // A box that stays open and keeps a draft continues the same edit when it gets the editor back
            const continues = reason === 'displaced' && rules.startOpen && rules.onRelease
            if (!continues || own?.isSettled) session = null
            if (reason === 'unmounted') startedWith = null
            forgetEditor()
            if (!rules.startOpen) onOpenChange(false)
        },
        noteFocus(hasFocus: boolean) {
            isFocused = hasFocus
        },
        /** Not only an open session: the surface also has an editor to type in. */
        isEditing: () => editor !== null,
    }
}
