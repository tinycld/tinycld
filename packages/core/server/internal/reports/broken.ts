// The marks of a saved report: `broken` says why it cannot run, and `guest_package` which guests read it. A definition
// can be large, so one report is in memory at a time.
import { type Db, kv, log, type WriteOptions } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { idPagesOf } from '@tinycld/core/server/internal/ids'
import { providedReports } from '@tinycld/core/server/internal/reports/entries'
import { guestPackageOf } from '@tinycld/core/server/internal/reports/guest-package'
import { specOf } from '@tinycld/core/server/internal/reports/stored'
import type { ShippedReports } from '@tinycld/core/shared/internal/reports/definition/binding'
import type { BrokenMark } from '@tinycld/core/shared/internal/reports/definition/broken'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { Refusal } from '@tinycld/core/shared/internal/reports/definition/problems'
import type { SourceMap } from '@tinycld/core/shared/internal/reports/definition/sources'

/** A message can quote the definition, and a key that nobody knows can have any length. */
const MOST_MESSAGE = 500
/** A path can have long keys. */
const MOST_MARK_BYTES = 64 * 1024

const cut = (message: string) =>
    message.length <= MOST_MESSAGE ? message : `${message.slice(0, MOST_MESSAGE - 1)}…`

function markFor({ status, problems, more }: Refusal): BrokenMark {
    const entries = Object.entries(problems)
    const mark: BrokenMark = {
        status,
        problems: Object.fromEntries(
            entries.map(([path, { code, message }]) => [path, { code, message: cut(message) }])
        ),
        ...(more !== undefined && { more }),
    }
    if (new TextEncoder().encode(JSON.stringify(mark)).length <= MOST_MARK_BYTES) return mark
    const count = entries.length + (more ?? 0)
    const message = `the definition has ${count} problems, too many to list; run the report to see them`
    return { status, problems: { spec: { code: 'too_many_problems', message } } }
}

/** The writes of the check of one report. Each one has its own key in a job run. */
type Step = 'guest' | 'note' | 'mark' | 'noted'

export interface CheckWork {
    db: Db
    sources: SourceMap
    params: ShippedReports
    /** `buildHash` of the server code that checks. */
    hash: string
    /** The reports up to this id are done. */
    after: string
    isLate: () => boolean
    /** For each broken report. When it gives true, this part ends. */
    onBroken?: (report: { id: string; title: string; mark: BrokenMark }) => boolean
    /** The options of a write, in a job run. */
    writeOptions?: (step: Step, id: string, version: number) => Promise<WriteOptions>
}

const FIELDS = [
    'title',
    'description',
    'source',
    'spec',
    'shipped_key',
    'guest_package',
    'broken',
] as const

const rowOf = (db: Pick<Db, 'get'>, id: string) =>
    db.get('core/reports', id, { fields: [...FIELDS] })
type Row = NonNullable<Awaited<ReturnType<typeof rowOf>>>

/** The mark for guests that the row must have, or undefined when it has it. */
function newGuestMark(row: Row): string | null | undefined {
    const mark = guestPackageOf(row, providedReports().shipped)
    return (row.guest_package || null) === mark ? undefined : mark
}

/**
 * Writes `guest_package` when the stored value differs from what the packages give now: a row can be from before the
 * field, and a package can change or drop its report. It loads no definition, so it comes before the note, and a
 * report that the check passes has the right mark too. It gives the row as it is after the write.
 */
async function markGuest(row: Row, { db, writeOptions }: CheckWork): Promise<Row | null> {
    if (newGuestMark(row) === undefined) return row
    await db.transaction(
        async tx => {
            const now = await rowOf(tx, row.id)
            const guest_package = now === null ? undefined : newGuestMark(now)
            if (guest_package === undefined) return
            await tx.update('core/reports', row.id, { guest_package }, { record: false })
        },
        await writeOptions?.('guest', row.id, row._version)
    )
    return rowOf(db, row.id)
}

/**
 * A check can end the memory of its call, and no `catch` goes on after that. So a note in `kv` says which report is
 * checked, until the check ends. A note that stays makes each later check of this build pass the report, until a save
 * gives it another version. Else one definition would stop each build at the same place.
 */
async function checkOne(id: string, work: CheckWork): Promise<boolean> {
    const { db, hash, writeOptions } = work
    const stored = await rowOf(db, id)
    if (stored === null) return false
    const row = await markGuest(stored, work)
    if (row === null) return false
    const key = `reports.note.${id}`
    const note = `${hash}.${row._version}`
    if ((await kv.get(key)) === note) {
        log.warn('reports.check', 'a report is not checked: a check of it did not end', { id })
        return false
    }
    // A transaction with its own key: a run that starts again reads the note and so makes other writes than the run
    // before, which must not move the keys of the writes after it
    const write = async (step: Step, change: () => Promise<unknown>) =>
        db.transaction(
            async () => void (await change()),
            await writeOptions?.(step, id, row._version)
        )
    await write('note', () => kv.set(key, note))
    const removeNote = () => write('noted', () => kv.delete(key))
    try {
        const isFull = await markOne(row, work)
        await removeNote()
        return isFull
    } catch (error) {
        await removeNote()
        throw error
    }
}

/** Checks one report, and writes its mark `broken` when the mark changes. It gives true when the part must end. */
async function markOne(row: Row, work: CheckWork): Promise<boolean> {
    const { db, sources, params, writeOptions, onBroken } = work
    const { id } = row
    const spec = specOf(row)
    let mark: BrokenMark | null
    try {
        const loaded = loadSpec(spec, sources, params)
        mark = 'refusal' in loaded ? markFor(loaded.refusal) : null
    } catch (error) {
        // A fault of the check, not of the report: its mark stays, and the other reports are checked
        log.error('reports.check', 'a report could not be checked', { id, error: String(error) })
        return false
    }
    if (!isSame(row.broken ?? null, mark)) {
        const text = JSON.stringify(spec)
        await db.transaction(
            async tx => {
                const now = await tx.get('core/reports', id, { fields: ['spec'] })
                // A save between the check and here has another definition, which this mark says nothing about
                if (now === null || JSON.stringify(specOf(now)) !== text) return
                await tx.update('core/reports', id, { broken: mark }, { record: false })
            },
            await writeOptions?.('mark', id, row._version)
        )
    }
    return mark !== null && (onBroken?.({ id, title: row.title ?? '', mark }) ?? false)
}

/** Checks saved reports by id until the time is over. `next` is the id after which the next part goes on. */
export async function checkSaved(
    work: CheckWork
): Promise<{ checked: number; next: string | null }> {
    const { db, after, isLate } = work
    let checked = 0
    const pages = idPagesOf(db, 'core/reports', { after: after || undefined, size: 100 })
    for await (const ids of pages) {
        for (const id of ids) {
            const isFull = await checkOne(id, work)
            checked += 1
            if (isFull || isLate()) return { checked, next: id }
        }
    }
    return { checked, next: null }
}
