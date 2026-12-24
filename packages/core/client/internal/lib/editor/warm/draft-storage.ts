import type { SurfaceId } from './warm-editor-store'

/**
 * What holds the drafts of the device (`draft-device.ts`): `localStorage` on the web, a file for each value on native. A
 * write that throws must leave the value of before. Each call is synchronous: the app can stop after the event that asks
 * for the last write.
 */
export interface KeyValues {
    keys(): string[]
    getItem(key: string): string | null
    setItem(key: string, value: string): void
    removeItem(key: string): void
}

/** The user of one server. Two servers can have a user with the same id. */
export interface DraftOwner {
    url: string
    userId: string
}

/**
 * `text`: the edit of a record. `reply`: the text in a box that nobody sent yet. `sent`: a message that went out, and
 * the server did not take it yet. A box can have more than one of these.
 */
export type DraftKind = 'text' | 'reply' | 'sent'

export interface DraftPlace {
    kind: DraftKind
    surfaceId: SurfaceId
    /** One edit. The end of an edit must not remove the text of a newer one. */
    id: string
}

/** The saved text when the edit began. */
export interface Began {
    /** As the caller gave it. */
    value: string
    /** As the editor writes the same text: `* x` comes back as `- x`. Null when the editor did not say it. */
    written: string | null
}

export interface DeviceDraft extends DraftPlace {
    html: string
    /** In the format of the surface. Null when that format cannot hold the text. */
    text: string | null
    began: Began
    /** The time of the write, in milliseconds. */
    at: number
    /** The user typed more after it, and the device did not take that. */
    isOlder: boolean
}

// Raise it when the form of a stored draft changes: a value of another form is removed
const FORM = 3
const PREFIX = 'tinycld_draft '
const USER_PREFIX = 'tinycld_draft_user '
const LONGEST_LIFE_MS = 30 * 24 * 60 * 60 * 1000

// In characters. A browser gives about 5 million of them to all parts of the app together.
// The first one counts only the HTML of the text. The entry has the text in the format of the surface and the saved
// text too, so it can be some times longer. The second one counts all of each entry.
export const MAX_DRAFT_LENGTH = 200 * 1024
export const MAX_TOTAL_LENGTH = 2 * 1024 * 1024

const ownerPrefix = ({ url, userId }: DraftOwner) => `${PREFIX}${url} ${userId} `

// Only a message has its id in the key: of each other kind, a surface has one entry
const keyOf = (owner: DraftOwner, { kind, id, surfaceId }: DraftPlace) =>
    `${ownerPrefix(owner)}${kind} ${kind === 'sent' ? id : '-'} ${surfaceId}`

const isText = (value: unknown): value is string => typeof value === 'string'
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value)

interface Entry extends Omit<DeviceDraft, 'kind' | 'surfaceId'> {
    /**
     * The number of the write: one more than the highest that the write found. It gives the order of the drafts, and not
     * `at`: two writes can be in one millisecond, and the clock of a device can go back. Two tabs that write at the same
     * moment can find the same highest number, so two drafts can have the same one.
     */
    order: number
}

/** The place and the size of an entry, without its text. */
interface Size {
    key: string
    order: number
    length: number
}

/** Drafts with the same number are in the order of their keys, so that each read gives the same list. */
const byOrder = (a: Pick<Size, 'key' | 'order'>, b: Pick<Size, 'key' | 'order'>) =>
    a.order - b.order || (a.key < b.key ? -1 : 1)

function parse(raw: string): Entry | null {
    let value: unknown
    try {
        value = JSON.parse(raw)
    } catch {
        return null
    }
    if (typeof value !== 'object' || value === null) return null
    const entry = value as Record<string, unknown>
    const { form, order, older, id, html, text, value: before, written, at } = entry
    const isKnown =
        form === FORM &&
        typeof order === 'number' &&
        (older === 0 || older === 1) &&
        isText(id) &&
        isText(html) &&
        isTextOrNull(text) &&
        isText(before) &&
        isTextOrNull(written) &&
        typeof at === 'number'
    if (!isKnown) return null
    return { id, html, text, began: { value: before, written }, at, order, isOlder: older === 1 }
}

function write(draft: DeviceDraft, order: number): string {
    const { id, html, text, began, at, isOlder } = draft
    const { value, written } = began
    // One digit for both: a full `localStorage` still takes a value of the same length
    const older = isOlder ? 1 : 0
    // `orderOf` needs these two at the start
    return JSON.stringify({ form: FORM, order, older, id, html, text, value, written, at })
}

const ORDER = new RegExp(`^\\{"form":${FORM},"order":(\\d+),`)

/** Not with `parse`: each write asks for the order of all drafts, and they can be long. */
const orderOf = (raw: string): number => Number(ORDER.exec(raw)?.[1] ?? 0)

const isOld = (at: number) => Date.now() - at > LONGEST_LIFE_MS

export type DraftStorage = ReturnType<typeof createDraftStorage>

/**
 * The texts that are not saved, on this device. Each draft has a key of its own, so two tabs of a browser do not write
 * over the drafts of each other.
 *
 * A key beside them names the user of each server. A tab that did not hear of a sign-out yet reads it before each write,
 * so it puts nothing back.
 *
 * `onFailure` gets the name of a failure, one time until a write works again. Never the error itself: its message can
 * have the text of the user in it.
 */
export function createDraftStorage(open: () => KeyValues, onFailure: (name: string) => void) {
    let isFailing = false

    function fail(name: string) {
        if (!isFailing) onFailure(name)
        isFailing = true
    }

    function guarded<T>(work: (store: KeyValues) => T, otherwise: T): T {
        try {
            return work(open())
        } catch (error) {
            fail(error instanceof Error ? error.name : 'unknown')
            return otherwise
        }
    }

    const keysOf = (store: KeyValues, prefix: string) =>
        store.keys().filter(key => key.startsWith(prefix))

    const isUser = (store: KeyValues, { url, userId }: DraftOwner) =>
        store.getItem(`${USER_PREFIX}${url}`) === userId

    function placeOf(owner: DraftOwner, key: string): DraftPlace | null {
        const prefix = ownerPrefix(owner)
        if (!key.startsWith(prefix)) return null
        const [, kind, id, surfaceId] =
            /^(text|reply|sent) (\S+) ([\s\S]*)$/.exec(key.slice(prefix.length)) ?? []
        return kind ? { kind: kind as DraftKind, id, surfaceId } : null
    }

    function readKey(store: KeyValues, owner: DraftOwner, key: string) {
        const place = placeOf(owner, key)
        const entry = place && parse(store.getItem(key) ?? '')
        if (!entry || isOld(entry.at)) return null
        const { order, ...rest } = entry
        const draft: DeviceDraft = { ...rest, kind: place.kind, surfaceId: place.surfaceId }
        return { key, order, draft }
    }

    /**
     * The device did not take the last text of an edit, so what it has of an earlier write is no more the last one. The
     * text of another edit is: another tab wrote it.
     */
    function markOlder(store: KeyValues, owner: DraftOwner, { surfaceId, id }: DraftPlace) {
        // Both: the kind of a reply changes with its text
        for (const kind of ['text', 'reply'] as const) {
            const key = keyOf(owner, { kind, surfaceId, id })
            const stored = readKey(store, owner, key)
            if (stored?.draft.id !== id || stored.draft.isOlder) continue
            try {
                store.setItem(key, write({ ...stored.draft, isOlder: true }, stored.order))
            } catch {
                // The copy with no mark is better than none. The caller tells about the failure
            }
        }
    }

    const sizesOf = (store: KeyValues, owner: DraftOwner): Size[] =>
        keysOf(store, ownerPrefix(owner)).map(key => {
            const raw = store.getItem(key) ?? ''
            return { key, length: raw.length, order: orderOf(raw) }
        })

    /** Removes the oldest of the other drafts when all of them are too long, with `length` characters for the new one. */
    function removeOldest(store: KeyValues, others: Size[], length: number) {
        let total = others.reduce((sum, other) => sum + other.length, length)
        for (const other of others.sort(byOrder)) {
            if (total <= MAX_TOTAL_LENGTH) return
            store.removeItem(other.key)
            total -= other.length
        }
    }

    return {
        /** The user of a server, or null when nobody is signed in there. The drafts of each other user go away. */
        setUser(url: string, userId: string | null): void {
            guarded(store => {
                const userKey = `${USER_PREFIX}${url}`
                const isSame = userId !== null && store.getItem(userKey) === userId
                // First the name of the user, so that no other tab writes between the steps
                if (!isSame) store.removeItem(userKey)
                const kept = userId === null ? null : ownerPrefix({ url, userId })
                for (const key of keysOf(store, `${PREFIX}${url} `)) {
                    if (kept === null || !key.startsWith(kept)) store.removeItem(key)
                }
                if (userId !== null && !isSame) store.setItem(userKey, userId)
            }, undefined)
        },
        /**
         * False when the device did not take the draft. The one before it stays then, with a mark that it is older. When
         * the storage does not take the mark, it stays with none.
         */
        write(owner: DraftOwner, draft: DeviceDraft): boolean {
            return guarded(store => {
                if (!isUser(store, owner)) return false
                const key = keyOf(owner, draft)
                const sizes = sizesOf(store, owner)
                const raw = write(draft, Math.max(0, ...sizes.map(({ order }) => order)) + 1)
                // A message has a place of its own, with nothing older in it
                const keepOlder = () => draft.kind !== 'sent' && markOlder(store, owner, draft)
                if (draft.html.length > MAX_DRAFT_LENGTH || raw.length > MAX_TOTAL_LENGTH) {
                    keepOlder()
                    fail('too long')
                    return false
                }
                try {
                    store.setItem(key, raw)
                } catch (error) {
                    keepOlder()
                    throw error
                }
                // Not before the write: one that fails must take the place of no other draft
                const others = sizes.filter(size => size.key !== key)
                removeOldest(store, others, raw.length)
                isFailing = false
                return true
            }, false)
        },
        /** In the order of the writes: the last one is the newest. */
        list(owner: DraftOwner): DeviceDraft[] {
            return guarded<DeviceDraft[]>(store => {
                if (!isUser(store, owner)) return []
                return keysOf(store, ownerPrefix(owner))
                    .flatMap(key => readKey(store, owner, key) ?? [])
                    .sort(byOrder)
                    .map(({ draft }) => draft)
            }, [])
        },
        /** The draft at a place. It can be of another edit, except for a message. */
        read(owner: DraftOwner, place: DraftPlace): DeviceDraft | null {
            return guarded<DeviceDraft | null>(
                store =>
                    isUser(store, owner)
                        ? (readKey(store, owner, keyOf(owner, place))?.draft ?? null)
                        : null,
                null
            )
        },
        /** Removes the text of this edit. The text of another edit of the same surface stays. */
        remove(owner: DraftOwner, place: DraftPlace): void {
            guarded(store => {
                const key = keyOf(owner, place)
                if (parse(store.getItem(key) ?? '')?.id === place.id) store.removeItem(key)
            }, undefined)
        },
        /** Removes each draft of a surface, or only those of one kind. */
        removeSurface(owner: DraftOwner, surfaceId: SurfaceId, kind?: DraftKind): void {
            guarded(store => {
                for (const key of keysOf(store, ownerPrefix(owner))) {
                    const place = placeOf(owner, key)
                    if (place?.surfaceId !== surfaceId) continue
                    if (kind === undefined || place.kind === kind) store.removeItem(key)
                }
            }, undefined)
        },
        /** For the start of the app: removes what is too old and what nobody can read, of each user. */
        clean(): void {
            guarded(store => {
                for (const key of keysOf(store, PREFIX)) {
                    const draft = parse(store.getItem(key) ?? '')
                    if (!draft || isOld(draft.at)) store.removeItem(key)
                }
            }, undefined)
        },
        /** The draft that a key of the storage belongs to, or null when it is none of this user. */
        placeOf,
    }
}
