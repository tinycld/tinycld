// One save of a form of settings of the server. A save with more than one write can fail in the middle, lose an answer or
// stop at a cancelled password dialog. So the save reads the settings before its writes and after a failure, and it says
// what the server has and not what the form sent.
import type { Operator, OperatorSetting } from '@ferrobase/client/operator'
import {
    droppedChanges,
    type FormValues,
    type PlannedWrite,
    planRemovals,
    planWrites,
    type ServerField,
} from '@tinycld/core/client/internal/lib/operator/server-form'

export interface ServerSettingsAccess {
    read: () => Promise<readonly OperatorSetting[]>
    /** Asks for a refusal of the value, and writes nothing. */
    check: (write: PlannedWrite) => Promise<unknown>
    write: (write: Pick<PlannedWrite, 'key' | 'value' | 'action'>) => Promise<unknown>
}

export function operatorAccess(
    call: <T>(work: (operator: Operator) => Promise<T>) => Promise<T>
): ServerSettingsAccess {
    return {
        read: async () => (await call(operator => operator.settings())).keys,
        check: ({ key, value }) =>
            call(operator => operator.setSetting(key, value, { dryRun: true })),
        write: ({ key, value, action }) =>
            action === 'remove'
                ? call(operator => operator.removeSetting(key))
                : call(operator => operator.setSetting(key, value)),
    }
}

/** What a failed save knows. It holds no value that the user wrote. */
export interface Attempt {
    writes: readonly Omit<PlannedWrite, 'value'>[]
    /** The writes that have a value to compare, without secrets. */
    values: Readonly<Record<string, unknown>>
    /** The time of the stored secret of each key before the save. */
    secretsBefore: Readonly<Record<string, number | undefined>>
    /** The keys whose write the server answered. */
    answered: readonly string[]
    /** The settings after the failure; undefined when the server did not answer. */
    after: readonly OperatorSetting[] | undefined
}

export interface Report {
    stored: string[]
    missing: string[]
    /** The stored secrets that the server uses with no restart. */
    inUse: string[]
    /** Secrets that can be the ones of this user or not: the server does not show a secret. */
    unknown: string[]
}

const secretTime = (entries: readonly OperatorSetting[], key: string) =>
    entries.find(entry => entry.key === key)?.stored?.updatedAt

function stateOf(
    write: Attempt['writes'][number],
    attempt: Attempt,
    entries: readonly OperatorSetting[]
): 'stored' | 'missing' | 'unknown' {
    const entry = entries.find(({ key }) => key === write.key)
    if (!entry) return 'missing'
    if (write.action === 'secret') {
        if (attempt.answered.includes(write.key)) return 'stored'
        // With no answer, a new time says only that some device stored a value
        const at = entry.stored?.updatedAt
        return at === undefined || at === attempt.secretsBefore[write.key] ? 'missing' : 'unknown'
    }
    const isThere =
        write.action === 'remove'
            ? entry.stored === null
            : entry.stored !== null && entry.stored.value === attempt.values[write.key]
    return isThere ? 'stored' : 'missing'
}

/**
 * What the server has of a failed save, from the settings that were read after it. `done` is a save whose last answer
 * was lost, and null is a save that stored nothing.
 */
export function reportOf(
    attempt: Attempt,
    entries: readonly OperatorSetting[] | undefined
): Report | 'done' | 'unknown' | null {
    if (attempt.writes.length === 0) return null
    if (entries === undefined) return 'unknown'
    const report: Report = { stored: [], missing: [], inUse: [], unknown: [] }
    for (const write of attempt.writes) {
        const state = stateOf(write, attempt, entries)
        report[state].push(write.label)
        if (state !== 'stored' || write.action !== 'secret') continue
        const entry = entries.find(({ key }) => key === write.key)
        if (entry?.appliesAt === 'now') report.inUse.push(write.label)
    }
    if (report.unknown.length > 0) return report
    if (report.missing.length === 0) return 'done'
    return report.stored.length === 0 ? null : report
}

/** Removes each stored value that the last start left out. A second run removes the rest. */
export async function removeUnused(server: ServerSettingsAccess, fields: readonly ServerField[]) {
    for (const next of planRemovals(fields, await server.read())) {
        await server.write(next)
    }
}

/** A removal whose answer was lost is done when the server has no stored value after it. */
export async function removeStored(server: ServerSettingsAccess, key: string) {
    try {
        await server.write({ key, action: 'remove' })
    } catch (error) {
        const after = await server.read().catch(() => undefined)
        if (after?.find(entry => entry.key === key)?.stored !== null) throw error
    }
}

/** What a save did that the form does not show. */
export interface Saved {
    /** The changes that are not written, since the app cannot change their keys now. */
    skipped: string[]
    /** The written secrets that the server uses with no restart. */
    secretsInUse: string[]
}

export function createServerSave(
    server: ServerSettingsAccess,
    { fields, changes }: { fields: readonly ServerField[]; changes: FormValues }
) {
    let planned: PlannedWrite[] = []
    let secretsBefore: Record<string, number | undefined> | undefined
    let last: PlannedWrite | undefined
    const answered = new Set<string>()

    return {
        /**
         * Can run a second time, after a proof: it then writes the rest of the same values, and
         * each secret again, which only this proves to be stored.
         */
        run: async (): Promise<Saved> => {
            const entries = await server.read()
            const writes = planWrites(fields, entries, changes)
            if (secretsBefore === undefined) {
                planned = writes
                secretsBefore = Object.fromEntries(
                    writes.map(({ key }) => [key, secretTime(entries, key)])
                )
            }
            // A refusal of a value comes before anything is written
            for (const next of writes.filter(({ isCheckable }) => isCheckable)) {
                last = next
                await server.check(next)
            }
            for (const next of writes) {
                last = next
                await server.write(next)
                answered.add(next.key)
            }
            const isNow = (key: string) =>
                entries.find(entry => entry.key === key)?.appliesAt === 'now'
            return {
                skipped: droppedChanges(fields, entries, changes),
                secretsInUse: writes
                    .filter(({ key, action }) => action === 'secret' && isNow(key))
                    .map(({ label }) => label),
            }
        },
        /** The key of the last request, for the field that shows its refusal. */
        lastKey: () => last?.key,
        attempt: async (): Promise<Attempt> => {
            const after = await server.read().catch(() => undefined)
            return {
                writes: planned.map(({ value, ...write }) => write),
                values: Object.fromEntries(
                    planned
                        .filter(({ action }) => action === 'set')
                        .map(({ key, value }) => [key, value])
                ),
                secretsBefore: secretsBefore ?? {},
                answered: [...answered],
                after,
            }
        },
    }
}
