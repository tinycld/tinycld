// One save of a form of settings of the server. A save with more than one write can fail in the middle, lose an answer or
// stop at a cancelled password dialog. So the save reads the settings before its writes and after a failure, and it says
// what the server has and not what the form sent.
import type { Operator, OperatorSetting } from '@ferrobase/client/operator'
import {
    type FormValues,
    type PlannedWrite,
    planWrites,
    type ServerField,
} from '@tinycld/core/client/internal/lib/operator/server-form'

export interface ServerSettingsAccess {
    read: () => Promise<readonly OperatorSetting[]>
    /** Asks for a refusal of the value, and writes nothing. */
    check: (write: PlannedWrite) => Promise<unknown>
    write: (write: PlannedWrite) => Promise<unknown>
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
    /** The settings after the failure; undefined when the server did not answer. */
    after: readonly OperatorSetting[] | undefined
}

export interface Report {
    stored: string[]
    missing: string[]
    /** The stored secrets that the server uses with no restart. */
    inUse: string[]
}

const secretTime = (entries: readonly OperatorSetting[], key: string) =>
    entries.find(entry => entry.key === key)?.stored?.updatedAt

function isStored(
    write: Attempt['writes'][number],
    attempt: Attempt,
    entries: readonly OperatorSetting[]
) {
    const entry = entries.find(({ key }) => key === write.key)
    if (!entry) return false
    if (write.action === 'remove') return entry.stored === null
    if (write.action === 'secret') {
        const at = entry.stored?.updatedAt
        return at !== undefined && at !== attempt.secretsBefore[write.key]
    }
    return entry.stored !== null && entry.stored.value === attempt.values[write.key]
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
    const report: Report = { stored: [], missing: [], inUse: [] }
    for (const write of attempt.writes) {
        if (!isStored(write, attempt, entries)) {
            report.missing.push(write.label)
            continue
        }
        report.stored.push(write.label)
        const entry = entries.find(({ key }) => key === write.key)
        if (write.action === 'secret' && entry?.appliesAt === 'now') report.inUse.push(write.label)
    }
    if (report.missing.length === 0) return 'done'
    return report.stored.length === 0 ? null : report
}

export function createServerSave(
    server: ServerSettingsAccess,
    { fields, changes }: { fields: readonly ServerField[]; changes: FormValues }
) {
    let planned: PlannedWrite[] = []
    let secretsBefore: Record<string, number | undefined> | undefined
    let last: PlannedWrite | undefined

    return {
        /** Can run a second time, after a proof: it then writes the rest of the same values. */
        run: async () => {
            const entries = await server.read()
            let writes = planWrites(fields, entries, changes)
            if (secretsBefore === undefined) {
                planned = writes
                secretsBefore = Object.fromEntries(
                    writes.map(({ key }) => [key, secretTime(entries, key)])
                )
            } else {
                const before = secretsBefore
                writes = writes.filter(
                    ({ key, action }) =>
                        action !== 'secret' || secretTime(entries, key) === before[key]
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
                after,
            }
        },
    }
}
