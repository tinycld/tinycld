import { currentDb } from '@tinycld/core/client/lib/data'
import { subscribeUsers } from '@tinycld/core/client/lib/session'
import type { RecordDraft } from '@tinycld/core/client/ui/forms/use-live-draft'

// The saves that `useAutoPatch` runs, by record. They outlive the form: a save can still be on its way when the user
// leaves the record, comes back, or opens its screen again.

interface RecordSaves {
    /** The server that gets the saves. */
    url: string
    /** What must still be saved, by the draft that has the values. */
    waiting: Map<RecordDraft, () => Promise<void>>
    /** Each draft that a save came from, the newest one last. */
    drafts: Set<RecordDraft>
}

const records = new Map<string, RecordSaves>()

async function runAll(recordKey: string, saves: RecordSaves) {
    for (const [draft, write] of saves.waiting) {
        saves.waiting.delete(draft)
        await write()
    }
    if (records.get(recordKey) === saves) records.delete(recordKey)
}

/**
 * Runs `write` when no other save of the record runs. A second one that waits for the same draft takes the place of the
 * first: both take the newest values when they run. `write` must not throw.
 */
export function saveInTurn(
    recordKey: string,
    draft: RecordDraft,
    write: () => Promise<void>
): void {
    const running = records.get(recordKey)
    const saves = running ?? {
        url: currentDb()?.url ?? '',
        waiting: new Map(),
        drafts: new Set(),
    }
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
export function forgetSaves(isOfUser: (saves: { url: string }) => boolean = () => true): void {
    for (const [recordKey, saves] of [...records]) {
        if (!isOfUser(saves)) continue
        saves.waiting.clear()
        records.delete(recordKey)
    }
}

const users = new Map<string, string | null>()

/** The changes of one user must not be saved in the name of the next one. */
export function setUserOfSaves(url: string, userId: string | null): void {
    const before = users.get(url)
    users.set(url, userId)
    if (before !== undefined && before !== userId) forgetSaves(saves => saves.url === url)
}
subscribeUsers(setUserOfSaves)
