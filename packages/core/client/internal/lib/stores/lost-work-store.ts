// The changes of live documents that the server does not take, for the notice of the page and the one of the shell.
// `internal/lib/realtime/document-rooms.ts` writes it, and takes an entry out when the user of its connection is gone.
// It imports nothing of `yjs`: the shell reads it, and `yjs` is not in the first bundle.
import type { Connection } from '@ferrobase/client'
import type { LostWorkRecord } from '@tinycld/core/client/lib/realtime/types'
import { create } from '@tinycld/core/client/lib/store'

export interface LostWorkEntry extends LostWorkRecord {
    connection: Connection
    /** A part of a page in front has the document, so the page says it */
    isInFront: boolean
    /** The user needs no notice of the shell for it any more */
    isHidden: boolean
}

interface LostWorkState {
    entries: readonly LostWorkEntry[]
}

export const useLostWorkStore = create<LostWorkState>()(() => ({ entries: [] }))

const WATCHED = [
    'connection',
    'problem',
    'title',
    'isCopied',
    'isInFront',
    'isHidden',
    'getCopy',
] as const

/** The entries that no page shows. Select it from the state: it keeps the array while no entry changes. */
export function leftEntries(): (state: LostWorkState) => readonly LostWorkEntry[] {
    let of: LostWorkState['entries'] | null = null
    let left: readonly LostWorkEntry[] = []
    return ({ entries }) => {
        if (of !== entries) {
            of = entries
            left = entries.filter(entry => !entry.isInFront && !entry.isHidden)
        }
        return left
    }
}

/** Keeps the place of an entry. An entry that did not change stays the same object. */
export function putLostWork(entry: LostWorkEntry): void {
    const { entries } = useLostWorkStore.getState()
    const before = entries.find(found => found.id === entry.id)
    if (before !== undefined && WATCHED.every(key => before[key] === entry[key])) return
    const next =
        before === undefined
            ? [...entries, entry]
            : entries.map(found => (found === before ? entry : found))
    useLostWorkStore.setState({ entries: next })
}

export function removeLostWork(id: number): void {
    const { entries } = useLostWorkStore.getState()
    if (!entries.some(found => found.id === id)) return
    useLostWorkStore.setState({ entries: entries.filter(found => found.id !== id) })
}
