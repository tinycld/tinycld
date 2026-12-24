import { newId } from '@ferrobase/client'
import { isNoOpEdit } from '@tinycld/core/client/internal/lib/editor/commit-policy'
import type { RichEditorHandle } from '@tinycld/core/client/internal/lib/editor/rich/handle'
import { onAppHide } from '@tinycld/core/client/internal/lib/on-app-hide'
import { deviceDrafts, draftOwnerNow, onSurfaceDrop, openEdits } from './device-drafts'
import type { Began, DraftPlace } from './draft-storage'
import { createDraftTimer } from './draft-timer'
import { forgetOverwritten, removeReplyCopy } from './kept-texts'
import type { SurfaceId } from './warm-editor-store'

interface EditOf {
    surfaceId: SurfaceId
    format: 'markdown' | 'html'
    /** The text of a box that nobody sent yet, and not the edit of a record. */
    isReply: boolean
    /** The saved text at the start. */
    value: string
    /** The text is no more the one that the edit began with. It runs before that text goes to the device. */
    onTyped: () => void
}

interface EditStart {
    /** The saved text as the editor writes it. */
    written: string
    /** The first text of the editor. Null when the device does not have it, so that the next write stores it. */
    shown: string | null
    /** The first text as HTML, when the device has it with the mark of an older version. A write would lose the mark. */
    olderHtml?: string | null
    /** The saved text as the caller gives it, when it is not the one of the start of the edit. */
    value?: string
}

const hasNoText = (html: string) =>
    !/<(img|hr)\b/.test(html) && html.replace(/<[^>]*>/g, '').trim() === ''

export type EditDraft = ReturnType<typeof createEditDraft>

/**
 * Keeps the text of one open edit on the device, for the case that the page or the app stops. The edit itself and the
 * texts that left the editor (`kept-texts.ts`) have the text in memory.
 */
export function createEditDraft(options: EditOf) {
    const { surfaceId, format, isReply, value: firstValue, onTyped } = options
    const owner = draftOwnerNow()
    let id: string = newId()
    let value = firstValue
    let began: Began = { value, written: null }
    let handle: RichEditorHandle | null = null
    /** Null while the editor does not show the text of the edit: what it has then is no text to store. */
    let saved: string | null = null
    /** The text that needs no write. */
    let known: string | null = null
    /** See `EditStart`. Null after the first change. */
    let olderHtml: string | null = null
    let isDropped = false
    let stopFollowing = () => {}

    openEdits.add(id)
    const timer = createDraftTimer(write)
    const stopHide = onAppHide(timer.flush)
    const stopDrop = onSurfaceDrop(dropped => {
        if (dropped !== surfaceId) return
        isDropped = true
        stop()
    })

    function setId(next: string) {
        openEdits.delete(id)
        id = next
        openEdits.add(id)
    }

    /** False when the device does not have the text of now. */
    function write(): boolean {
        if (owner === null || saved === null || isDropped) return false
        const now = handle?.readNow(format)
        if (!now) return false
        const { html, text } = now
        if (html === olderHtml || (text !== null && text === known)) return true
        olderHtml = null
        onTyped()
        const isNothing = isReply ? hasNoText(html) : text !== null && isNoOpEdit(text, saved)
        if (isNothing) {
            known = text
            remove()
            return true
        }
        // A box shows its draft as a text of its format. A text that the format cannot hold comes back as an edit
        const kind = isReply && text !== null ? 'reply' : 'text'
        const at = Date.now()
        const place = { kind, surfaceId, id } as const
        if (!deviceDrafts.write(owner, { ...place, html, text, began, at, isOlder: false })) {
            // Only a stored text needs no other write
            known = null
            return false
        }
        known = text
        if (kind === 'reply') removeKind('text')
        else if (isReply) removeKind('reply')
        if (kind === 'text') forgetOverwritten(surfaceId)
        return true
    }

    function removeKind(kind: 'text' | 'reply') {
        if (owner === null) return
        if (kind === 'reply') removeReplyCopy(owner, surfaceId)
        else deviceDrafts.remove(owner, { kind, surfaceId, id })
    }

    /** What the device has of the box now. */
    function copies(): DraftPlace[] {
        if (owner === null) return []
        // The draft can be of the edit before, which gave its text to the owner of the box
        const reply = deviceDrafts.read(owner, { kind: 'reply', surfaceId, id })
        const places: DraftPlace[] = [{ kind: 'text', surfaceId, id }]
        return reply ? [...places, { kind: 'reply', surfaceId, id: reply.id }] : places
    }

    function remove() {
        if (isReply) removeKind('reply')
        removeKind('text')
    }

    function pause() {
        timer.stop()
        saved = null
    }

    function stop() {
        pause()
        openEdits.delete(id)
        stopFollowing()
        stopHide()
    }

    return {
        /** The id of the text in this edit. A text that leaves the editor keeps it. */
        id: () => id,
        began: () => began,
        /** The surface went away for good, so its text goes nowhere. */
        isDropped: () => isDropped,
        /** The editor of this edit. On native and after a rebuild it can be another one. */
        follow(next: RichEditorHandle) {
            if (handle === next || isDropped) return
            stopFollowing()
            handle = next
            stopFollowing = next.onChange(timer.change)
        },
        /** The editor shows the text of the edit, so each change from now on is of the user. */
        start(from: EditStart) {
            if (isDropped) return
            const { written, shown } = from
            value = from.value ?? value
            saved = written
            known = shown
            olderHtml = from.olderHtml ?? null
            // A record with another spelling of the same text did not change
            const isSame = began.written === null || isNoOpEdit(began.written, written)
            if (isSame) began = { value, written }
            // What the user typed in the meantime
            timer.change()
        },
        /** The edit goes on with a text that the device has. */
        continueWith(text: { id: string; began: Began }) {
            setId(text.id)
            began = text.began
        },
        /** The next text of a box that stays open is another edit. */
        startNext(nextValue: string) {
            setId(newId())
            value = nextValue
            began = { value, written: null }
        },
        /** False when the device does not have the text of now. */
        writeNow: timer.run,
        copies,
        /** A save has the text now. `start` ends it. */
        pause,
        remove,
        /** The surface has the editor no more. `isDropped` still follows the surface until `end`. */
        stop,
        end() {
            stop()
            stopDrop()
        },
    }
}
