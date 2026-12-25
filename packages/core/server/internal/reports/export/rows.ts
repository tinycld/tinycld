// The rows of an export and what its writer needs before the first one. This is the one place of the export that reads the
// report, so the read of the rows as a stream replaces only this file.
import type { RouteContext } from 'ferrobase:server'
import type { ReadDefinition } from '@tinycld/core/server/internal/reports/definition'
import { PastRows } from '@tinycld/core/server/internal/reports/engine/run/grouped'
import { type RunOptions, runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { serverRead } from '@tinycld/core/server/internal/reports/engine/server-read'
import { choiceLabels } from '@tinycld/core/server/internal/reports/export/labels'
import type { ExportReader } from '@tinycld/core/server/internal/reports/export/sheet'
import { factsOf } from '@tinycld/core/server/internal/reports/run-facts'
import type { ChoiceLabels } from '@tinycld/core/shared/internal/reports/params'
import { foldedSections, hasRows } from '@tinycld/core/shared/internal/reports/row-cells'
import type {
    ResultColumn,
    ResultRow,
    RunResult,
} from '@tinycld/core/shared/internal/reports/types'

/** The most time of one statement that the server gives. */
const STATEMENT_MS = 30_000
const BATCH_ROWS = 500

export interface ExportInput {
    readonly definition: ReadDefinition
    readonly params: Readonly<Record<string, unknown>>
    readonly options: RunOptions & { readonly today: string }
    /** The file has at most this many rows. With more, `openExportRows` throws `PastRows`. */
    readonly mostRows: number
    /** For a file that names the choices of the params. */
    readonly labelsFor?: ExportReader
    /** Its end also ends the read, for a caller that did not get the rows. */
    readonly signal: AbortSignal
}

export interface ExportRows {
    /** The columns, the params, the notices and the texts of the header. */
    readonly head: Pick<RunResult, 'columns' | 'heading' | 'headerLines' | 'notices' | 'params'>
    /** The ids of the money columns whose rows have more than one currency. */
    readonly twoCurrencies: ReadonlySet<string>
    /** False when the report has no detail row and no group row. The file then has no totals. */
    readonly hasRows: boolean
    /** The number of rows in the file. */
    readonly count: number
    readonly labels: ReadonlyMap<string, ChoiceLabels>
    /** The rows in the order of the report. Each batch is read when the one before it is written. */
    readonly batches: AsyncIterable<readonly ResultRow[]>
    /** Ends the read. Call it one time, also when not all batches were taken. */
    close(): Promise<void>
}

function hasTwoCurrencies({ currencyCell }: ResultColumn, rows: readonly ResultRow[]): boolean {
    if (!currencyCell) return false
    let first: unknown
    for (const { cells } of rows) {
        const code = cells[currencyCell]
        if (!code) continue
        first ??= code
        if (code !== first) return true
    }
    return false
}

function countOf(rows: readonly ResultRow[]): number {
    if (!hasRows(rows)) return 0
    const isFolded = foldedSections()
    return rows.filter(row => !isFolded(row)).length
}

async function* batchesOf(rows: readonly ResultRow[]) {
    for (let at = 0; at < rows.length; at += BATCH_ROWS) yield rows.slice(at, at + BATCH_ROWS)
}

/** Reads the report with the rights of its reader. */
export async function openExportRows(
    { db }: Pick<RouteContext, 'db'>,
    { definition, params, options, mostRows, labelsFor, signal }: ExportInput
): Promise<ExportRows> {
    const { spec, sources, reader } = definition
    const { result, labels } = await db.read(async read => {
        const reading = serverRead(read)
        const run = await runReport({
            spec,
            params,
            // One more row tells that the report has too many
            options: { ...options, limit: mostRows + 1 },
            reader,
            reading,
            sources,
            limits: { timeoutMs: STATEMENT_MS, pageCap: mostRows + 1, refuseOver: mostRows },
            signal,
        })
        const ask = { params, today: options.today, zone: options.zone }
        const limits = { timeoutMs: STATEMENT_MS, signal }
        const found = labelsFor
            ? await choiceLabels(
                  await factsOf(definition, ask, reading, limits),
                  run.params,
                  labelsFor
              )
            : new Map<string, ChoiceLabels>()
        return { result: run, labels: found }
    })
    const { rows, page, topics, ...head } = result
    if (rows.length > mostRows || page?.next) throw new PastRows({ topics })
    const amounts = head.columns.filter(({ type, totalType }) =>
        [type, totalType].includes('money')
    )
    return {
        head,
        twoCurrencies: new Set(
            amounts.filter(column => hasTwoCurrencies(column, rows)).map(({ id }) => id)
        ),
        hasRows: hasRows(rows),
        count: countOf(rows),
        labels,
        batches: batchesOf(rows),
        async close() {},
    }
}
