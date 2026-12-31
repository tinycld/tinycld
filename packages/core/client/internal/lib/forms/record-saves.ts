import { guardUnload } from '@tinycld/core/client/internal/lib/unload-guard'
import { currentDb } from '@tinycld/core/client/lib/data'
import { subscribeUsers } from '@tinycld/core/client/lib/session'
import type { RecordDraft } from '@tinycld/core/client/ui/forms/use-live-draft'

// The saves that `useAutoPatch` runs, by record. They outlive the form: a save can still be on its way when the user
// leaves the record, comes back, or opens its screen again.

/** The time that one user is signed in to a server. A visit belongs to one, and can save nothing after its end. */
export interface SaveSession {
    url: string
    /** Undefined while nobody knows it. */
    userId: string | null | undefined
}

interface RecordSaves {
    session: SaveSession
    /** What must still be saved, by the draft that has the values. */
    waiting: Map<RecordDraft, () => Promise<void>>
    /** Each draft that a save came from, the newest one last. */
    drafts: Set<RecordDraft>
}

const records = new Map<string, RecordSaves>()
const sessions = new Map<string, SaveSession>()
const listeners = new Set<() => void>()

/** The session of the server on the screen. The same object until its user changes. */
export function sessionOfSaves(): SaveSession {
    const url = currentDb()?.url ?? ''
    const known = sessions.get(url)
    if (known) return known
    const session = { url, userId: undefined }
    sessions.set(url, session)
    return session
}

export const isOpenSession = (session: SaveSession) => sessions.get(session.url) === session

export function subscribeSessionOfSaves(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

async function runAll(recordKey: string, saves: RecordSaves) {
    for (const [draft, write] of saves.waiting) {
        saves.waiting.delete(draft)
        await write()
    }
    if (records.get(recordKey) === saves) records.delete(recordKey)
}

/**
 * Runs `write` when no other save of the record runs. A second one that waits for the same draft takes the place of the
 * first: both take the newest values when they run. `write` must not throw. Does nothing after the end of the session.
 */
export function saveInTurn(
    session: SaveSession,
    recordKey: string,
    draft: RecordDraft,
    write: () => Promise<void>
): void {
    if (!isOpenSession(session)) return
    const running = records.get(recordKey)
    const saves = running ?? { session, waiting: new Map(), drafts: new Set() }
    saves.waiting.set(draft, write)
    saves.drafts.add(draft)
    if (running) return
    records.set(recordKey, saves)
    void runAll(recordKey, saves)
}

/** Puts `write` in the place of a save of the draft that waits. */
export function replaceWaitingSave(
    recordKey: string,
    draft: RecordDraft,
    write: () => Promise<void>
): void {
    const waiting = records.get(recordKey)?.waiting
    if (waiting?.has(draft)) waiting.set(draft, write)
}

export const isSaving = (recordKey: string) => records.has(recordKey)

/** The drafts with a save that runs or waits, the newest one first. */
export const draftsInSaves = (recordKey: string): RecordDraft[] =>
    [...(records.get(recordKey)?.drafts ?? [])].reverse()

/** Forgets each save that waits, and each draft. A save on its way ends, and nothing comes after it. */
function endSession(session: SaveSession): void {
    sessions.delete(session.url)
    for (const [recordKey, saves] of [...records]) {
        if (saves.session !== session) continue
        saves.waiting.clear()
        records.delete(recordKey)
    }
}

// A closed tab loses a save that runs or waits
guardUnload(() => records.size > 0)

/** Ends each session. */
export function forgetSaves(): void {
    for (const session of [...sessions.values()]) endSession(session)
}

/** The changes of one user must not be saved in the name of the next one. */
export function setUserOfSaves(url: string, userId: string | null): void {
    const session = sessions.get(url)
    if (session && session.userId === undefined) {
        session.userId = userId
        return
    }
    if (session?.userId === userId) return
    if (session) endSession(session)
    sessions.set(url, { url, userId })
    for (const listener of listeners) listener()
}
subscribeUsers(setUserOfSaves)
