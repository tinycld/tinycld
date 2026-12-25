// The mark `broken` of a saved report: why it cannot run. A definition can have 128 KiB, so one report is in memory at a
// time.
import { type Db, log, type WriteOptions } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { idPagesOf } from '@tinycld/core/server/internal/ids'
import { specOf } from '@tinycld/core/server/internal/reports/stored'
import { rethrowIfMemoryEnded } from '@tinycld/core/server/memory-ended'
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

export interface CheckWork {
    db: Db
    sources: SourceMap
    params: ShippedReports
    /** The reports up to this id are done. */
    after: string
    isLate: () => boolean
    /** For each broken report. When it gives true, this part ends. */
    onBroken?: (report: { id: string; title: string; mark: BrokenMark }) => boolean
    /** The options of the write of a mark, in a job run. */
    writeOptions?: (id: string, version: number) => Promise<WriteOptions>
}

/** Checks one report, and writes its mark when the mark changes. It gives true when the part must end. */
async function checkOne(id: string, work: CheckWork): Promise<boolean> {
    const { db, sources, params, writeOptions, onBroken } = work
    const row = await db.get('core/reports', id)
    if (row === null) return false
    const spec = specOf(row)
    let mark: BrokenMark | null
    try {
        const loaded = loadSpec(spec, sources, params)
        mark = 'refusal' in loaded ? markFor(loaded.refusal) : null
    } catch (error) {
        rethrowIfMemoryEnded(error)
        // A fault of the check, not of the report: its mark stays, and the other reports are checked
        log.error('reports.check', 'a report could not be checked', { id, error: String(error) })
        return false
    }
    if (!isSame(row.broken ?? null, mark)) {
        const text = JSON.stringify(spec)
        await db.transaction(
            async tx => {
                const now = await tx.get('core/reports', id)
                // A save between the check and here has another definition, which this mark says nothing about
                if (now === null || JSON.stringify(specOf(now)) !== text) return
                await tx.update('core/reports', id, { broken: mark })
            },
            await writeOptions?.(id, row._version)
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
