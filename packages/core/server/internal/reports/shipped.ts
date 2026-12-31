// Makes the stored reports match the reports that the packages ship. A new one belongs to the first manager. A higher
// revision replaces the title, the description and the definition, also what a person changed, and keeps the owner, the
// publishing and the shares. A report that no package gives stays.
import { type Db, log, type Tx } from 'ferrobase:server'
import { shippedProblems } from '@tinycld/core/server/internal/reports/shipped-check'
import type { ShippedReport } from '@tinycld/core/server/internal/reports/source-types'
import { specFields } from '@tinycld/core/server/internal/reports/stored'
import type { ShippedReports } from '@tinycld/core/shared/internal/reports/definition/binding'
import type { SourceMap } from '@tinycld/core/shared/internal/reports/definition/sources'

/** A log line has a limit, and a definition can have many problems. */
const MOST_LOGGED = 1_000

/**
 * The oldest active owner, else the oldest active admin. A user has no date of creation, and an id starts with the time
 * at which it was made.
 */
export async function firstManager(db: Pick<Db, 'find'>): Promise<string | null> {
    for (const role of ['owner', 'admin'] as const) {
        const [first] = await db.find('users', {
            where: { role: { _eq: role }, disabled: { _eq: false }, deleted: { _eq: false } },
            orderBy: [{ field: 'id', direction: 'asc' }],
            fields: ['id'],
            limit: 1,
        })
        if (first !== undefined) return first.id
    }
    return null
}

const storedOf = async (db: Pick<Tx, 'find'>, key: string) => {
    const [row] = await db.find('core/reports', {
        where: { shipped_key: { _eq: key } },
        fields: ['shipped_revision'],
        limit: 1,
    })
    return row
}

const isCurrent = (row: { shipped_revision?: number | null }, { revision }: ShippedReport) =>
    (row.shipped_revision ?? 0) >= revision

/** Looks again in the transaction, so two jobs at one time make one report. */
async function save(tx: Tx, report: ShippedReport, owner: string) {
    const { key, title, description = '', spec, revision, unpublished = false } = report
    const values = {
        title,
        description,
        ...specFields(spec),
        shipped_revision: revision,
        broken: null,
        updated: Date.now(),
    }
    const row = await storedOf(tx, key)
    if (row === undefined) {
        const record = {
            ...values,
            owner,
            shipped_key: key,
            published: !unpublished,
            published_by: unpublished ? null : owner,
        }
        await tx.create('core/reports', record, { record: false })
    } else if (!isCurrent(row, report)) {
        await tx.update('core/reports', row.id, values, { record: false })
    }
}

export interface ShipWork {
    db: Db
    owner: string
    reports: readonly ShippedReport[]
    sources: SourceMap
    params: ShippedReports
    /** The reports up to this key are done. */
    after: string
    isLate: () => boolean
    /** The write key of a write of a job run. */
    keyOf: (...parts: (string | number)[]) => Promise<string>
}

/** Ships until the time is over. It gives the key after which the next part goes on, or null at the end. */
export async function shipReports(work: ShipWork): Promise<string | null> {
    const { db, owner, sources, params, after, isLate, keyOf } = work
    const open = work.reports
        .filter(({ key }) => key > after)
        .toSorted((a, b) => (a.key < b.key ? -1 : 1))
    for (const [index, report] of open.entries()) {
        const row = await storedOf(db, report.key)
        if (row !== undefined && isCurrent(row, report)) continue
        // Not in the transaction: the check of a definition can take a long time
        const problems = shippedProblems(report, sources, params)
        if (problems.length > 0) {
            log.warn('reports.shipped', 'a shipped report is not shipped', {
                report: report.key,
                problems: problems.join('; ').slice(0, MOST_LOGGED),
            })
        } else {
            await db.transaction(tx => save(tx, report, owner), {
                key: await keyOf('ship', report.key, report.revision),
            })
        }
        if (isLate() && index < open.length - 1) return report.key
    }
    return null
}
