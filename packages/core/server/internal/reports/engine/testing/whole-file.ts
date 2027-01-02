import { openReport } from '@tinycld/core/server/internal/reports/engine/run/file'
import { type RunInput, runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { foldedSections, hasRows } from '@tinycld/core/shared/internal/reports/row-cells'
import type { ResultRow, RunResult } from '@tinycld/core/shared/internal/reports/types'

// A file has the rows of a run that has them all in one page.

/** More rows than a report of a test has. */
const MOST_ROWS = 1_000_000

const allOf = ({ limits, options, ...input }: RunInput): RunInput => ({
    ...input,
    // A figure of a file opens nothing
    drillTargets: undefined,
    options: { ...options, limit: MOST_ROWS, cursor: undefined },
    limits: { ...limits, pageCap: MOST_ROWS, rowCap: MOST_ROWS },
})

type WholeReport = Omit<RunResult, 'page' | 'topics' | 'manual'>

/** The run without what a file does not have. */
export async function wholeRun(input: RunInput): Promise<WholeReport> {
    const { rows, page, topics, manual, ...result } = await runReport(allOf(input))
    return { ...result, rows: rows.map(({ open, ...row }) => row) }
}

/** What a file tells before its first row, computed from all of its rows. */
export function toldBy({ columns, rows }: Pick<RunResult, 'columns' | 'rows'>) {
    const isFolded = foldedSections()
    const shown = rows.filter(row => !isFolded(row))
    const amounts = columns.filter(
        ({ type, totalType, mixedCurrency }) =>
            [type, totalType].includes('money') && !mixedCurrency
    )
    const isMixed = ({ currencyCell = '' }: RunResult['columns'][number]) =>
        new Set(rows.flatMap(({ cells }) => cells[currencyCell] || [])).size > 1
    return {
        hasRows: hasRows(rows),
        count: hasRows(rows) ? shown.length : 0,
        twoCurrencies: new Set(amounts.filter(isMixed).map(({ id }) => id)),
    }
}

/** All parts of a file, and what it told before them. */
export async function wholeFile(input: RunInput, mostRows = MOST_ROWS, manyGroups?: number) {
    const { head, rows, notices, ...told } = await openReport(allOf(input), mostRows, manyGroups)
    const found: ResultRow[] = []
    for await (const batch of rows()) found.push(...batch)
    const result: WholeReport = { ...head, rows: found, notices: notices() }
    return { told, result }
}
