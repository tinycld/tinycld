import { newId } from '@ferrobase/client'
import { isNoOpEdit } from '@tinycld/core/client/internal/lib/editor/commit-policy'
import { currentDb, subscribeDb } from '@tinycld/core/client/lib/data'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'
import { deviceDrafts, draftOwnerNow, onDraftOfOtherTab, openEdits } from './device-drafts'
import type { Began, DeviceDraft, DraftOwner, DraftPlace } from './draft-storage'
import type { SurfaceId } from './warm-editor-store'

/**
 * A text that left the editor and is not known to be safe yet. The surface shows it again when it opens. It is HTML,
 * because a text that cannot be written as Markdown is one of the reasons for a failed save.
 *
 * The device has a copy (`device-drafts.ts`), from which these come back after a reload.
 */
export interface KeptText {
    /** Of the edit. The copy on the device has it too. Only `separateFrom` changes it. */
    id: string
    readonly surfaceId: SurfaceId
    /** Null until the read of the editor ends, and when the read failed. */
    html: string | null
    /** The same text in the format of the surface. Null until it is known, and when the format cannot hold it. */
    text: string | null
    /** The end of the read. It never fails. */
    isRead: Promise<void>
    /**
     * For a text whose surface goes away: the end of the choice to save it or to put the one of before back. It never
     * fails.
     */
    isLeft?: Promise<void>
    /** `busy`: a read or a save runs. `unsaved`: it failed, or nobody took the text. `done`: the text is safe. */
    state: 'busy' | 'unsaved' | 'done'
    /** A message that went out. While it is busy, its box is empty for the next one. */
    readonly isSent: boolean
    /** It came from the device: the page or the app stopped before the text was saved, or another tab has it. */
    readonly isFromDevice: boolean
    /** The user typed more after it, and the device did not take that. */
    isOlder: boolean
    /**
     * What the device has of the same text from before, under other names: the texts that the edit began with, and the
     * draft of the box of a message. They go away when the device has this text, or when it is safe, and not before.
     */
    olderCopies: readonly DraftPlace[]
    /** Of a document that the server has at each character. The device stores nothing of it. */
    readonly isShared: boolean
    /** The saved text when the edit began. */
    readonly began: Began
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
    /** In the format of the surface. */
    text?: Promise<string>
    isSent: boolean
    value: string
    isShared?: boolean
    isOlder?: boolean
    /** The texts that the edit began with. */
    from?: readonly KeptText[]
    id?: string
    began?: Began
}

const useKeptTexts = create<{ texts: readonly KeptText[] }>()(() => ({ texts: [] }))
resetOnUserChange(useKeptTexts)

const textsNow = () => useKeptTexts.getState().texts
const textsOf = (surfaceId: SurfaceId) => textsNow().filter(text => text.surfaceId === surfaceId)

const keepOnly = (isKept: (text: KeptText) => boolean) =>
    useKeptTexts.setState(({ texts }) => ({ texts: texts.filter(isKept) }))

const placeOf = ({ id, surfaceId, isSent }: KeptText): DraftPlace => ({
    kind: isSent ? 'sent' : 'text',
    surfaceId,
    id,
})

const fromDevice = (draft: DeviceDraft): KeptText => {
    const { kind, surfaceId, id, html, text, began, isOlder } = draft
    return {
        id,
        surfaceId,
        html,
        text,
        isRead: Promise.resolve(),
        state: 'unsaved',
        isSent: kind === 'sent',
        isFromDevice: true,
        isOlder,
        olderCopies: [],
        isShared: false,
        began,
        valueBefore: began.value,
        committed: null,
    }
}

/**
 * Takes over what the device has for a surface, or for all. For each text with a copy in memory, the one in memory
 * stays: it is as new, and a save of it can run.
 */
export function loadKeptTexts(surfaceId?: SurfaceId): void {
    const isMeant = (one: { surfaceId: SurfaceId }) =>
        surfaceId === undefined || one.surfaceId === surfaceId
    const owner = draftOwnerNow()
    const stored = owner ? deviceDrafts.list(owner) : []
    const loaded = stored.filter(draft => draft.kind !== 'reply' && isMeant(draft)).map(fromDevice)
    const own = textsNow().filter(text => !text.isFromDevice || !isMeant(text))
    const isNew = ({ id }: KeptText) => !openEdits.has(id) && own.every(text => text.id !== id)
    // The newest of a surface is the last one, and the ones of this page are newer
    useKeptTexts.setState({ texts: [...loaded.filter(isNew), ...own] })
}

/**
 * Another tab wrote or removed one draft. It writes each few seconds while the user types there, so this reads only that
 * draft, and changes the state only for another text.
 */
function followOtherTab(place: DraftPlace): void {
    const owner = draftOwnerNow()
    if (!owner || place.kind === 'reply') return
    const isSent = place.kind === 'sent'
    const stored = deviceDrafts.read(owner, place)
    // The other tab sends this message now. Here it would look like one that did not go out
    if (isSent && stored) return
    const texts = textsNow()
    const isReplaced = (text: KeptText) =>
        text.isFromDevice &&
        text.surfaceId === place.surfaceId &&
        text.isSent === isSent &&
        (!isSent || text.id === place.id)
    const before = texts.filter(isReplaced)
    const isSame = before.some(
        ({ id, html, isOlder }) =>
            id === stored?.id && html === stored.html && isOlder === stored.isOlder
    )
    if (isSame) return
    const others = texts.filter(text => !isReplaced(text))
    const isNew = stored && !openEdits.has(stored.id) && others.every(({ id }) => id !== stored.id)
    if (!isNew && before.length === 0) return
    useKeptTexts.setState({ texts: isNew ? [fromDevice(stored), ...others] : others })
}

subscribeDb(() => loadKeptTexts())
loadKeptTexts()
onDraftOfOtherTab(followOtherTab)

/** An edit of this page wrote its text over the one that another tab stored for the same record. */
export function forgetOverwritten(surfaceId: SurfaceId): void {
    const isOther = (text: KeptText) =>
        text.surfaceId === surfaceId && text.isFromDevice && !text.isSent
    if (textsNow().some(isOther)) keepOnly(text => !isOther(text))
}

/**
 * Writes a text to the device, for a page that stops. Not a text that the surface dropped in the meantime. False when
 * the device does not have it.
 */
export function storeKeptText(text: KeptText): boolean {
    const { html, began, isShared, isOlder } = text
    const owner = draftOwnerNow()
    if (!owner || html === null || isShared || !textsNow().includes(text)) return false
    const draft = { ...placeOf(text), html, text: text.text, began, at: Date.now(), isOlder }
    if (!deviceDrafts.write(owner, draft)) return false
    for (const place of text.olderCopies) deviceDrafts.remove(owner, place)
    text.olderCopies = []
    return true
}

/** Removes the draft of a box, but not one that a message on its way needs, because the device did not take the message. */
export function removeReplyCopy(owner: DraftOwner, surfaceId: SurfaceId): void {
    const id = deviceDrafts.read(owner, { kind: 'reply', surfaceId, id: '' })?.id
    const isNeeded = textsOf(surfaceId).some(({ olderCopies }) =>
        olderCopies.some(place => place.kind === 'reply' && place.id === id)
    )
    if (!isNeeded) deviceDrafts.removeSurface(owner, surfaceId, 'reply')
}

/**
 * Writes the texts of a surface that the device does not have: it lost them to a newer edit, which is over now, or it
 * has only what the user typed until a moment before.
 */
export function restoreStored(surfaceId: SurfaceId): void {
    const owner = draftOwnerNow()
    if (!owner) return
    const texts = textsOf(surfaceId)
    const last = texts.findLast(({ isSent }) => !isSent)
    for (const text of texts) {
        if (!text.isSent && text !== last) continue
        const storedId = deviceDrafts.read(owner, placeOf(text))?.id ?? null
        const isOlder = storedId === text.id && !text.isFromDevice
        if (storedId === null || isOlder) storeKeptText(text)
    }
}

const copiesOf = (texts: readonly KeptText[]): DraftPlace[] =>
    texts.flatMap(text => [placeOf(text), ...text.olderCopies])

/** An open edit has these texts now, and stored them as its own. */
export function removeStored(texts: readonly KeptText[]): void {
    const owner = draftOwnerNow()
    if (!owner) return
    for (const place of copiesOf(texts)) deviceDrafts.remove(owner, place)
}

/**
 * Keeps a text from the moment at which it leaves the editor. It is synchronous, because another surface with the same
 * id can open in the same step. End it with `releaseText` or `markUnsaved`.
 */
export function holdText(options: NewKeptText): KeptText {
    const { owner, surfaceId, html, isSent, value, id = newId(), from = [] } = options
    const text: KeptText = {
        id,
        surfaceId,
        html: null,
        text: null,
        isRead: Promise.resolve(),
        state: 'busy',
        isSent,
        isFromDevice: false,
        isOlder: options.isOlder ?? false,
        // A text that the edit went on with has the same id, and this one takes its place
        olderCopies: copiesOf(from.filter(before => before.id !== id)),
        isShared: options.isShared ?? false,
        began: options.began ?? { value, written: null },
        valueBefore: value,
        committed: null,
    }
    // A format that cannot hold the text is no failure of the read
    const inFormat = options.text?.catch(() => null) ?? null
    text.isRead = Promise.all([html, inFormat]).then(
        ([read, written]) => {
            text.html = read
            text.text = written
        },
        // Who asked for the read has the error too, and tells the user
        () => forgetText(text)
    )
    if ((currentDb()?.key ?? null) === owner) {
        useKeptTexts.setState(({ texts }) => ({ texts: [...texts, text] }))
    }
    return text
}

/** Forgets a text in memory only: the copy on the device is still of its user. */
export function forgetText(text: KeptText): void {
    text.state = 'done'
    keepOnly(other => other !== text)
}

/** The text is saved, or the user dropped it. */
export function releaseText(text: KeptText): void {
    removeStored([text])
    text.state = 'done'
    // By id: after a new connection, a copy of the same text can be here
    keepOnly(({ id }) => id !== text.id)
}

/** The text stays until the surface shows it. */
export function markUnsaved(text: KeptText): void {
    if (text.state !== 'busy') return
    text.state = 'unsaved'
    // The row of the surface shows it now
    useKeptTexts.setState(({ texts }) => ({ texts: [...texts] }))
    restoreStored(text.surfaceId)
}

/**
 * Forgets the texts with which an edit began, when the text of that edit takes their place. Each other text of the
 * surface stays, because the server can still refuse it.
 */
export function dropReplaced(replaced: readonly KeptText[]): void {
    keepOnly(text => !replaced.includes(text))
}

/** The surface shows the texts now, so it has them. One that is still busy can fail later, and stays. */
export function takeTexts(shown: readonly KeptText[]): void {
    keepOnly(text => text.state === 'busy' || !shown.includes(text))
}

/** The edit of `text` never had these texts, so the end of `text` must not remove them, here or on the device. */
export function separateFrom(text: KeptText, others: readonly KeptText[]): void {
    // A refused message is the last text that left the editor, and comes back itself
    if (others.includes(text)) return
    // The edit took the id of the text with which it wanted to go on
    if (others.some(({ id }) => id === text.id)) text.id = newId()
    const ids = new Set(copiesOf(others).map(({ id }) => id))
    text.olderCopies = text.olderCopies.filter(({ id }) => !ids.has(id))
}

/** The user dropped the edit that showed these texts, or it did not show them. They are older than each text here. */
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

const refusedIn = (texts: readonly KeptText[], surfaceId: SurfaceId) =>
    texts.filter(text => text.surfaceId === surfaceId && text.isSent && text.state === 'unsaved')

/** The messages of a box that did not go out. */
export const refusedTextsOf = (surfaceId: SurfaceId): KeptText[] => refusedIn(textsNow(), surfaceId)

/** What a surface shows when it opens, in place of `value`. `hasDraft`: `value` is a newer text that nobody sent. */
export function textsToShow(
    surfaceId: SurfaceId,
    value: string,
    hasDraft = false,
    texts = textsNow()
): KeptText[] {
    const last = texts.findLast(
        text => text.surfaceId === surfaceId && !text.isSent && !isOlderThan(value, text)
    )
    if (last) return [last]
    return hasDraft ? [] : refusedIn(texts, surfaceId)
}

const isSaved = (value: string, { isSent, text }: KeptText) =>
    !isSent && text !== null && isNoOpEdit(text, value)

/** The texts for the row "You have text that is not saved". None while a save of the surface runs. */
export function useUnsavedTexts(surfaceId: SurfaceId, value: string, hasDraft: boolean) {
    const texts = useKeptTexts(state => state.texts)
    if (texts.some(text => text.surfaceId === surfaceId && text.state === 'busy')) return []
    return textsToShow(surfaceId, value, hasDraft, texts).filter(text => !isSaved(value, text))
}

/** A box has a message that did not go out, and a newer text takes its place in the box for now. */
export function useHasHiddenMessage(surfaceId: SurfaceId, hasDraft: boolean): boolean {
    return useKeptTexts(({ texts }) => hasDraft && refusedIn(texts, surfaceId).length > 0)
}

/**
 * Removes a text of the device that the record has already: the save ended well, and the page did not hear of it. Not a
 * text of this page: the record shows the text of a save before the server took it.
 */
export function dropSavedTexts(surfaceId: SurfaceId, value: string): void {
    const texts = textsOf(surfaceId)
    if (texts.some(({ state }) => state === 'busy')) return
    for (const text of texts) {
        if (text.isFromDevice && isSaved(value, text)) releaseText(text)
    }
}

/** The saved text is another one than at the start of the edit, so a save of that edit would replace it. */
export const hasChangedSince = (value: string, { value: before, written }: Began): boolean =>
    !isNoOpEdit(value, before) && (written === null || !isNoOpEdit(value, written))

/** The user dropped the texts that a surface did not save. A save that runs goes on. */
export function discardUnsaved(surfaceId: SurfaceId): void {
    for (const text of textsOf(surfaceId)) {
        if (text.state === 'unsaved') releaseText(text)
    }
}

/** Forgets each text of a surface, also one whose save never ends. */
export function dropKeptTexts(surfaceId: SurfaceId): void {
    keepOnly(text => text.surfaceId !== surfaceId)
}
