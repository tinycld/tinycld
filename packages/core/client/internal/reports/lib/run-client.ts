import { FerrobaseError } from '@ferrobase/client'
import type { QueryClient } from '@tanstack/react-query'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { QueryRefusal } from '@tinycld/core/client/lib/query-errors'
import {
    type ServerFetch,
    ServerUnreachableError,
    refusalOf as serverRefusalOf,
} from '@tinycld/core/client/lib/server-fetch'
import { type ReportQuery, withQuery } from '@tinycld/core/client/reports/lib/report-hosts'
import { readerTimeZone, type Zone, zoneOf } from '@tinycld/core/shared/internal/reports/date-time'
import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { DisplayOptions } from '@tinycld/core/shared/internal/reports/format'
import { packageOfSource } from '@tinycld/core/shared/internal/reports/source-key'
import type {
    CatalogSource,
    ParamOptionsPage,
    Problem,
    ResultRow,
    RunResult,
} from '@tinycld/core/shared/internal/reports/types'
import { mergePages } from './rows'

// The routes of the reports. Run, export and param-options are routes of the package of the source. A run is a read sent
// by POST, because a draft spec does not fit in a URL. The refusals a person can cause (400, 403, 408, 422) come back as
// data, so the global query error handler does not report them; every other failure is thrown. One exception:
// useReportRun throws a later page's refusal as LoadMoreRefused, so the query keeps the pages shown and marks only the
// next page failed (R8).

/** One key of a reader's sort: a column of the result, ascending or descending. */
export type ViewSort = { col: string; dir: 'asc' | 'desc' }

export interface RunOptions {
    expand?: unknown[][]
    expandAll?: boolean
    /**
     * Groups the reader closed under an open level or Expand all (J1b); not in the
     * rows or fold key.
     */
    collapse?: unknown[][]
    cursor?: string
    limit?: number
    /** The reader's sort, before the report's own; detail rows only, inside their groups. */
    sort?: ViewSort[]
    /** The reader's day, which presets resolve against. */
    today: string
    /**
     * The reader's time zone (T2), added by runReport when it sends the body, so it
     * is never in the rows or fold key.
     */
    zone?: Zone
    /**
     * The reader's number format and hidden columns. Sent by an export only
     * (export-client.ts), whose file shows it; a run does not read it, because the
     * view formats its own cells.
     */
    display?: DisplayOptions
}

export type RunBody =
    | {
          reportId: string
          /** The source of the saved report. It gives the address of the route, and it is not sent. */
          source: string
          params: Record<string, unknown>
          options: RunOptions
          query?: ReportQuery
      }
    | {
          spec: ReportSpec
          params: Record<string, unknown>
          options: RunOptions
          query?: ReportQuery
      }

export type RunRefusal =
    | { kind: 'invalid'; message: string; problems: Problem[] }
    | { kind: 'missing'; message: string; problems: Problem[] }
    | { kind: 'no-access' }
    | { kind: 'timeout' }
    /** The call of the server had not enough memory for this report. */
    | { kind: 'too-large' }
    /** A source does not let this reader run it. The message says why, in the words of its package. */
    | { kind: 'refused'; message: string }

export type RunOutcome = { kind: 'ok'; result: RunResult } | RunRefusal

/** One page of a run, tagged with the rows key and fold key of the body that asked for it. */
export type RunPage = RunOutcome & { rowsKey: string; foldKey: string }

/**
 * A later page's refusal (R8). It is thrown, not returned as a page, so the query
 * keeps the pages already shown and marks only the next page failed; a first page's
 * refusal stays the run's own state.
 */
export class LoadMoreRefused extends QueryRefusal {
    readonly refusal: RunRefusal

    constructor(refusal: RunRefusal) {
        super(`reports.run: a later page was refused (${refusal.kind})`)
        this.refusal = refusal
    }
}

// What decides a run's rows, apart from its params (the server resolves those and
// returns them on the result): the saved report, or the draft spec without its
// display, which holds only line layouts per width, and the reader's sort. Other
// options are left out, so a group fold, the next page or a new day keeps the
// reader's place; a new sort is a new order, so its list starts at the top (F11).
// Without a sort the key is as it always was (R11). The param definitions
// (spec.params) stay in the key on purpose: a param-def edit is a design edit.
export function rowsKeyOf(body: RunBody): string {
    const sort = body.options.sort?.length ? `|sort:${JSON.stringify(body.options.sort)}` : ''
    // A package's query picks which records the run reads, so a run of one scope
    // never keeps the rows of another.
    const scope = body.query ? `|query:${withQuery('', body.query)}` : ''
    if ('reportId' in body) return `report:${body.reportId}${sort}${scope}`
    const { display: _display, ...rowsSpec } = body.spec
    return `spec:${JSON.stringify(rowsSpec)}${sort}${scope}`
}

// Two bodies with the same fold key ask for the same run but for which groups it
// opens (and which page): a fold keeps the reader's place (F11).
export function foldKeyOf(body: RunBody): string {
    const {
        expand: _expand,
        expandAll: _expandAll,
        collapse: _collapse,
        cursor: _cursor,
        limit: _limit,
        ...options
    } = body.options
    return JSON.stringify({ ...body, options })
}

// What a page's limit counts (J1a, R3): group, opening, detail and subtotal rows.
// Total and computed rows repeat on every page and never count.
const COUNTED_KINDS: ReadonlySet<ResultRow['kind']> = new Set([
    'group',
    'opening',
    'detail',
    'subtotal',
])

/** How many rows of a run's result a page's limit counts. */
export function pageRowCount(result: RunResult): number {
    return result.rows.filter(row => COUNTED_KINDS.has(row.kind)).length
}

/** The address of a route of the package of a source. */
const reportsPath = (source: string, route: string) =>
    `/api/${packageOfSource(source)}/reports/${route}`

/** The body as it is sent: a route refuses a key that it does not know. */
function withoutSource<T extends object>(body: T) {
    const { source: _source, ...sent } = body as T & { source?: string }
    return sent
}

export function problemsOf(data: unknown): Problem[] {
    if (!isRecord(data)) return []
    const out: Problem[] = []
    for (const [path, problem] of Object.entries(data)) {
        if (
            isRecord(problem) &&
            typeof problem.code === 'string' &&
            typeof problem.message === 'string'
        ) {
            out.push({ path, code: problem.code, message: problem.message })
        }
    }
    return out.sort((a, b) => a.path.localeCompare(b.path))
}

/** The code of a call that used all its memory. At the pin `c3f57962b`, a route still answers `server_error` for it. */
export const OUT_OF_MEMORY = 'out_of_memory'

export const TOO_LARGE_TO_RUN =
    'This report is too large to run. Choose a shorter period, or use fewer rows, columns or formulas.'

/** The refusal that a status and its answer mean, or null for a failure. */
export function refusalOf(status: number, answer: unknown): RunRefusal | null {
    const body = isRecord(answer) ? answer : {}
    const error = isRecord(body.error) ? body.error : {}
    const message = typeof error.message === 'string' ? error.message : ''
    const code = typeof error.code === 'string' ? error.code : ''
    if (code === 'reader_refused' && status >= 400 && status < 500) {
        return { kind: 'refused', message }
    }
    // The same request ends the same way, so it is no failure to try again
    if (code === OUT_OF_MEMORY) return { kind: 'too-large' }
    // These two name no part of the report, or are not a name that is gone: the reason is the message
    if (code === 'too_many_rows' || code === 'amount_too_large') {
        const problems = problemsOf(body.problems)
        return {
            kind: 'invalid',
            message,
            problems: problems.length > 0 ? problems : [{ path: 'spec', code, message }],
        }
    }
    switch (status) {
        case 400:
            return { kind: 'invalid', message, problems: problemsOf(body.problems) }
        case 422:
            return { kind: 'missing', message, problems: problemsOf(body.problems) }
        case 403:
            return { kind: 'no-access' }
        case 408:
            return { kind: 'timeout' }
    }
    return null
}

/** A route of the reports answered with a failure. */
class RouteFailure extends FerrobaseError {
    constructor(
        readonly status: number,
        code: string,
        message: string
    ) {
        super(code, message)
    }
}

async function failureOf(response: Response): Promise<Error> {
    const error = await serverRefusalOf(response, `The server answered ${response.status}.`)
    if (!(error instanceof FerrobaseError)) return error
    return new RouteFailure(response.status, error.code, error.message)
}

const NOT_IMPLEMENTED = 501

/**
 * The server could not be reached, or failed (5xx, including the read-only 503). A 501 and each 4xx are final: the same
 * request gets the same answer.
 */
export function isTransientRunError(error: unknown): boolean {
    if (error instanceof ServerUnreachableError) return true
    return error instanceof RouteFailure && error.status >= 500 && error.status !== NOT_IMPLEMENTED
}

/** A route that only reads, so its request can go out again. */
const readByPost = (body: unknown, signal: AbortSignal | undefined) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
    repeatable: true,
})

export async function runReport(
    serverFetch: ServerFetch,
    body: RunBody,
    signal?: AbortSignal
): Promise<RunOutcome> {
    const source = 'spec' in body ? body.spec.source : body.source
    // The zone goes on the sent body only: it is read once per app start (R3), so
    // it never needs to split a cached run.
    const options = { ...body.options, zone: zoneOf(readerTimeZone()) }
    const sent = withoutSource({ ...body, options })
    const response = await serverFetch(reportsPath(source, 'run'), readByPost(sent, signal))
    if (response.ok) return { kind: 'ok', result: await response.json() }
    const answer: unknown = await response
        .clone()
        .json()
        .catch(() => null)
    const refusal = refusalOf(response.status, answer)
    if (refusal) return refusal
    throw await failureOf(response)
}

/** The rows a run page asks for (group, opening, detail and subtotal rows count, J1a). */
export const RUN_PAGE_SIZE = 200
/** The most rows the server gives a page (run.go runLimits.maxPage). */
export const RUN_MAX_PAGE = 1000

export function withPage(body: RunBody, cursor: string, limit = RUN_PAGE_SIZE): RunBody {
    return {
        ...body,
        options: { ...body.options, limit, cursor: cursor || undefined },
    }
}

/** The id of the last group row in these results, in document order. */
export function lastGroupRowOf(results: readonly RunResult[]): string | undefined {
    for (let p = results.length - 1; p >= 0; p--) {
        const rows = results[p].rows
        for (let r = rows.length - 1; r >= 0; r--) {
            if (rows[r].kind === 'group') return rows[r].id
        }
    }
    return undefined
}

/**
 * The id of the group row at or above the row `rowId` in these results, in document
 * order: the group the reader is in when that row is at the top of the view.
 * Undefined when the results do not hold the row, or no group row comes before it.
 */
export function groupRowAt(
    results: readonly RunResult[],
    rowId: string | undefined
): string | undefined {
    if (rowId === undefined) return undefined
    let group: string | undefined
    for (const result of results) {
        for (const row of result.rows) {
            if (row.kind === 'group') group = row.id
            if (row.id === rowId) return group
        }
    }
    return undefined
}

/**
 * A run's first page, holding at least `target` rows (what a page's limit counts,
 * `pageRowCount`) and the row `untilRow` when the run has them: the server's pages
 * are fetched in turn and joined into one (mergePages), and the next page follows
 * from the last one's cursor. A target of 0
 * with no row is one page. The first request asks for the usual page or the target;
 * when a page has come and only the row is still missing, each next request asks
 * for the server's most, so a row far down takes few requests.
 */
export async function runFirstPage(
    serverFetch: ServerFetch,
    body: RunBody,
    target: number,
    signal?: AbortSignal,
    untilRow?: string
): Promise<RunOutcome> {
    const results: RunResult[] = []
    let cursor = ''
    let loaded = 0
    let holdsRow = !untilRow
    do {
        const limit =
            results.length > 0 && loaded >= target && !holdsRow
                ? RUN_MAX_PAGE
                : Math.min(RUN_MAX_PAGE, Math.max(RUN_PAGE_SIZE, target - loaded))
        const outcome = await runReport(serverFetch, withPage(body, cursor, limit), signal)
        if (outcome.kind !== 'ok') return outcome
        results.push(outcome.result)
        loaded += pageRowCount(outcome.result)
        holdsRow ||= outcome.result.rows.some(row => row.id === untilRow)
        cursor = outcome.result.page?.next ?? ''
    } while (cursor && (loaded < target || !holdsRow))
    return { kind: 'ok', result: mergePages(results) }
}

/**
 * One param-options request: a saved report the reader can view or a draft spec, the
 * param, and what to read. `group` reads one group's options ('' is the blank group);
 * `values` asks for the labels of those values; `params` are the run's other params,
 * which a `where` may read. The `source` of a saved report gives the address of the
 * route, and it is not sent.
 */
export type ParamOptionsBody = ({ reportId: string; source: string } | { spec: ReportSpec }) & {
    param: string
    search?: string
    after?: string
    group?: string
    values?: string[]
    limit?: number
    params?: Record<string, unknown>
    /** The reader's day, which presets resolve against. */
    today: string
    /** The reader's time zone (T2), added by fetchParamOptions when it sends the body. */
    zone?: Zone
    /** A package's params for the source (report-hosts). */
    query?: ReportQuery
}

/** One page of a choice param's options, read under the reader's rules. */
export async function fetchParamOptions(
    serverFetch: ServerFetch,
    body: ParamOptionsBody,
    signal?: AbortSignal
): Promise<ParamOptionsPage> {
    const source = 'spec' in body ? body.spec.source : body.source
    const sent = withoutSource({ ...body, zone: zoneOf(readerTimeZone()) })
    const path = reportsPath(source, 'param-options')
    const response = await serverFetch(path, readByPost(sent, signal))
    if (!response.ok) throw await failureOf(response)
    return response.json()
}

export async function fetchCatalog(
    serverFetch: ServerFetch,
    signal?: AbortSignal
): Promise<CatalogSource[]> {
    const response = await serverFetch('/api/core/reports/sources', { signal })
    if (!response.ok) throw await failureOf(response)
    const { sources }: { sources: CatalogSource[] } = await response.json()
    return sources
}

/** The react-query key every report run sits under; the run body follows it. */
export const RUN_QUERY_KEY = ['reports', 'run'] as const

function isRunOf(queryKey: readonly unknown[], reportId: string): boolean {
    const body = queryKey[RUN_QUERY_KEY.length]
    return (
        typeof body === 'object' &&
        body !== null &&
        'reportId' in body &&
        body.reportId === reportId
    )
}

/**
 * Drops every cached run of a saved report. After its spec changes, a cached run
 * would show the old figures as current until the next run answered.
 */
export function forgetSavedRuns(queryClient: QueryClient, reportId: string) {
    queryClient.removeQueries({
        queryKey: RUN_QUERY_KEY,
        predicate: query => isRunOf(query.queryKey, reportId),
    })
}

const SORT_OPTION_PATH = 'options.sort'

/**
 * Why the run refused the reader's sort (a column the report no longer has, R8):
 * the message of the first problem under options.sort, else null.
 */
export function refusalSortProblem(problems: readonly Problem[]): string | null {
    const problem = problems.find(
        p => p.path === SORT_OPTION_PATH || p.path.startsWith(`${SORT_OPTION_PATH}.`)
    )
    return problem?.message ?? null
}
