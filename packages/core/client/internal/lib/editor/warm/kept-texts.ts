import { currentDb } from '@tinycld/core/client/lib/data'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'
import type { SurfaceId } from './warm-editor-store'

/**
 * A text that left the editor and is not known to be safe yet. The surface shows it again when it opens. It is HTML,
 * because a text that cannot be written as Markdown is one of the reasons for a failed save.
 */
export interface KeptText {
    readonly surfaceId: SurfaceId
    /** Null until the read of the editor ends, and when the read failed. */
    html: string | null
    /** The end of the read. It never fails. */
    isRead: Promise<void>
    /** `busy`: a read or a save runs. `unsaved`: it failed, or nobody took the text. `done`: the text is safe. */
    state: 'busy' | 'unsaved' | 'done'
    /** A message that went out. While it is busy, its box is empty for the next one. */
    readonly isSent: boolean
    /** The value of the surface when the text left the editor. */
    readonly valueBefore: string
    /** The text as `onCommit` got it, or null when it did not run. */
    committed: string | null
}

interface NewKeptText {
    /** The key of the `Db` when the text was typed: a late text must not reach the next user. */
    owner: string | null
    surfaceId: SurfaceId
    html: Promise<string>
    isSent: boolean
    value: string
}

const useKeptTexts = create<{ texts: readonly KeptText[] }>()(() => ({ texts: [] }))
resetOnUserChange(useKeptTexts)

const keepOnly = (isKept: (text: KeptText) => boolean) =>
    useKeptTexts.setState(({ texts }) => ({ texts: texts.filter(isKept) }))

/**
 * Keeps a text from the moment at which it leaves the editor. It is synchronous, because another surface with the same
 * id can open in the same step. End it with `releaseText` or `markUnsaved`.
 */
export function holdText({ owner, surfaceId, html, isSent, value }: NewKeptText): KeptText {
    const text: KeptText = {
        surfaceId,
        html: null,
        isRead: Promise.resolve(),
        state: 'busy',
        isSent,
        valueBefore: value,
        committed: null,
    }
    text.isRead = html.then(
        read => {
            text.html = read
        },
        // Who asked for the read has the error too, and tells the user
        () => releaseText(text)
    )
    if ((currentDb()?.key ?? null) === owner) {
        useKeptTexts.setState(({ texts }) => ({ texts: [...texts, text] }))
    }
    return text
}

/** The text is saved, or the user dropped it. */
export function releaseText(text: KeptText): void {
    text.state = 'done'
    keepOnly(other => other !== text)
}

/** The text stays until the surface shows it. */
export function markUnsaved(text: KeptText): void {
    if (text.state === 'busy') text.state = 'unsaved'
}

/**
 * Forgets the older texts of a record, so it has one running save at most. `text` came from an edit that began with
 * them, or with a newer record. Each message of a box stays, because the server can refuse any of them.
 */
export function dropOlder(text: KeptText): void {
    if (text.isSent) return
    const { texts } = useKeptTexts.getState()
    const older = new Set(texts.slice(0, Math.max(0, texts.indexOf(text))))
    keepOnly(other => other.isSent || other.surfaceId !== text.surfaceId || !older.has(other))
}

/** The surface shows the texts now, so it has them. One that is still busy can fail later, and stays. */
export function takeTexts(shown: readonly KeptText[]): void {
    keepOnly(text => text.state === 'busy' || !shown.includes(text))
}

/** The user dropped the edit that showed these texts. They are older than each text that is here. */
export function putBackTexts(shown: readonly KeptText[]): void {
    useKeptTexts.setState(({ texts }) => ({
        texts: [...shown.filter(text => !texts.includes(text)), ...texts],
    }))
}

/** The record changed after the save began, and not through this save. The save can also never end. */
const isOlderThan = (value: string, { state, committed, valueBefore }: KeptText) =>
    state === 'busy' &&
    committed !== null &&
    value !== valueBefore &&
    value.trim() !== committed.trim()

/** The messages of a box that did not go out. */
export const refusedTextsOf = (surfaceId: SurfaceId): KeptText[] =>
    useKeptTexts
        .getState()
        .texts.filter(
            text => text.surfaceId === surfaceId && text.isSent && text.state === 'unsaved'
        )

/** What a surface shows when it opens, in place of `value`. `hasDraft`: `value` is a newer text that nobody sent. */
export function textsToShow(surfaceId: SurfaceId, value: string, hasDraft = false): KeptText[] {
    const last = useKeptTexts
        .getState()
        .texts.findLast(text => text.surfaceId === surfaceId && !text.isSent)
    if (last && !isOlderThan(value, last)) return [last]
    return hasDraft ? [] : refusedTextsOf(surfaceId)
}

/** Forgets each text of a surface, also one whose save never ends. */
export function dropKeptTexts(surfaceId: SurfaceId): void {
    keepOnly(text => text.surfaceId !== surfaceId)
}
