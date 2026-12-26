import { QueryClient } from '@tanstack/react-query'
import { ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'
import { readerTimeZone, zoneOf } from '@tinycld/core/shared/internal/reports/date-time'
import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { ResultRow, RunResult } from '@tinycld/core/shared/internal/reports/types'
import { describe, expect, it, vi } from 'vitest'
import { fakeReportsServer, refusedAnswer, type SentRequest } from './fake-reports-server'
import {
    fetchCatalog,
    fetchParamOptions,
    foldKeyOf,
    forgetSavedRuns,
    groupRowAt,
    isTransientRunError,
    lastGroupRowOf,
    type ParamOptionsBody,
    pageRowCount,
    RUN_PAGE_SIZE,
    RUN_QUERY_KEY,
    type RunBody,
    refusalOf,
    refusalSortProblem,
    rowsKeyOf,
    runFirstPage,
    runReport,
} from './run-client'

const send = vi.fn()
const server = fakeReportsServer(request => send(request))

const sentRequest = (at: number) => send.mock.calls.at(at)?.[0] as SentRequest

describe('refusalOf', () => {
    it('reads a 422 as missing parts with each problem by spec path', () => {
        const answer = {
            error: {
                code: 'unknown_source',
                message: 'The report names something that does not exist.',
            },
            problems: {
                source: { code: 'unknown_source', message: 'the source "zoo.gone" does not exist' },
                'columns.1.path.0.link': { code: 'unknown_link', message: 'no link "keeper"' },
            },
        }
        expect(refusalOf(422, answer)).toEqual({
            kind: 'missing',
            message: 'The report names something that does not exist.',
            problems: [
                {
                    path: 'columns.1.path.0.link',
                    code: 'unknown_link',
                    message: 'no link "keeper"',
                },
                {
                    path: 'source',
                    code: 'unknown_source',
                    message: 'the source "zoo.gone" does not exist',
                },
            ],
        })
    })

    it('reads 400, 403 and 408', () => {
        const invalid = { error: { code: 'invalid_request', message: 'The report is not valid.' } }
        expect(refusalOf(400, invalid)).toEqual({
            kind: 'invalid',
            message: 'The report is not valid.',
            problems: [],
        })
        expect(refusalOf(403, {})).toEqual({ kind: 'no-access' })
        expect(refusalOf(408, null)).toEqual({ kind: 'timeout' })
    })

    it('keeps the words of a source that refuses the reader, at each 4xx', () => {
        const answer = { error: { code: 'reader_refused', message: 'Ask for the zoo role.' } }
        for (const status of [400, 402, 403, 404, 422]) {
            expect(refusalOf(status, answer)).toEqual({
                kind: 'refused',
                message: 'Ask for the zoo role.',
            })
        }
        expect(refusalOf(500, answer)).toBeNull()
    })

    it('gives the reason of too many rows and of an amount that is too large', () => {
        const rows = 'The report reads too many rows. Filter it.'
        expect(refusalOf(400, { error: { code: 'too_many_rows', message: rows } })).toEqual({
            kind: 'invalid',
            message: rows,
            problems: [{ path: 'spec', code: 'too_many_rows', message: rows }],
        })
        const problem = { code: 'amount_too_large', message: 'An amount is too large.' }
        const amount = { error: problem, problems: { spec: problem } }
        // Not "missing": no name of the report is gone
        expect(refusalOf(422, amount)).toEqual({
            kind: 'invalid',
            message: 'An amount is too large.',
            problems: [{ path: 'spec', ...problem }],
        })
    })

    it('reads the end of the memory of the call as a report that is too large', () => {
        const error = { code: 'out_of_memory', message: 'The server could not answer.' }
        expect(refusalOf(500, { error })).toEqual({ kind: 'too-large' })
    })

    it('leaves every other status to be thrown', () => {
        expect(refusalOf(500, {})).toBeNull()
        expect(refusalOf(404, {})).toBeNull()
    })
})

describe('isTransientRunError', () => {
    const body: RunBody = {
        reportId: 'r1',
        source: 'zoo.animals',
        params: {},
        options: { today: '2026-11-06' },
    }
    const failureOf = (status: number) =>
        runReport(fakeReportsServer(() => refusedAnswer(status)).fetch, body).catch(
            (error: unknown) => error
        )

    it('retries an unreachable or failing server only', async () => {
        expect(isTransientRunError(new ServerUnreachableError('down'))).toBe(true)
        expect(isTransientRunError(await failureOf(502))).toBe(true)
        expect(isTransientRunError(await failureOf(503))).toBe(true)
        expect(isTransientRunError(await failureOf(500))).toBe(true)
        expect(isTransientRunError(await failureOf(404))).toBe(false)
        // The server has no such thing: a second request gets the same answer
        expect(isTransientRunError(await failureOf(501))).toBe(false)
        expect(isTransientRunError(new Error('boom'))).toBe(false)
    })
})

describe('fetchParamOptions', () => {
    it('posts the request to the route of the package and returns the page', async () => {
        const page = {
            options: [{ value: 'a', label: 'Bank', group: 'cash' }],
            groups: [{ value: 'cash', label: 'Cash' }],
            groupsCut: true,
            next: 'c1',
        }
        send.mockResolvedValueOnce(page)
        const signal = new AbortController().signal
        const asked = { reportId: 'r1', param: 'accounts', search: 'ba', today: '2026-11-01' }
        const body = { ...asked, source: 'zoo.animals' }
        await expect(fetchParamOptions(server.fetch, body, signal)).resolves.toEqual(page)
        // The source only gives the address: the route refuses a key that it does not know
        expect(sentRequest(-1)).toEqual({
            path: '/api/zoo/reports/param-options',
            method: 'POST',
            body: { ...asked, zone: zoneOf(readerTimeZone()) },
            signal,
            repeatable: true,
        })
    })

    it('takes the package of a draft from its spec', async () => {
        send.mockResolvedValueOnce({ options: [], groups: [] })
        const spec: ReportSpec = { version: 4, source: 'sales.orders', columns: [] }
        await fetchParamOptions(server.fetch, { spec, param: 'p', today: '2026-11-01' })
        expect(sentRequest(-1).path).toBe('/api/sales/reports/param-options')
    })
})

describe('fetchCatalog', () => {
    it('reads the sources of the server', async () => {
        send.mockResolvedValueOnce({ sources: [{ key: 'zoo.animals' }] })
        await expect(fetchCatalog(server.fetch)).resolves.toEqual([{ key: 'zoo.animals' }])
        expect(sentRequest(-1)).toMatchObject({ path: '/api/core/reports/sources', method: 'GET' })
    })

    it('throws for a refusal', async () => {
        send.mockResolvedValueOnce(refusedAnswer(403, { error: { message: 'No.' } }))
        await expect(fetchCatalog(server.fetch)).rejects.toThrow('No.')
    })
})

describe('forgetSavedRuns', () => {
    it('drops the cached runs of one saved report and keeps the others', () => {
        const client = new QueryClient()
        const keyOf = (body: unknown) => [...RUN_QUERY_KEY, body]
        const mine = keyOf({ reportId: 'r1', source: 'zoo.animals', params: {}, options: {} })
        const mineFiltered = keyOf({
            reportId: 'r1',
            source: 'zoo.animals',
            params: { day: 'x' },
            options: {},
        })
        const other = keyOf({ reportId: 'r2', source: 'zoo.animals', params: {}, options: {} })
        const draft = keyOf({ spec: { source: 'a.b' }, params: {}, options: {} })
        for (const key of [mine, mineFiltered, other, draft]) client.setQueryData(key, 'cached')
        forgetSavedRuns(client, 'r1')
        expect(client.getQueryData(mine)).toBeUndefined()
        expect(client.getQueryData(mineFiltered)).toBeUndefined()
        expect(client.getQueryData(other)).toBe('cached')
        expect(client.getQueryData(draft)).toBe('cached')
    })
})

describe('rowsKeyOf', () => {
    const spec: ReportSpec = { version: 4, source: 'a.b', columns: [] }
    const options = { today: '2026-11-06' }

    it('keys a saved report on its id, whatever its params or options', () => {
        const key = rowsKeyOf({ reportId: 'r1', source: 'zoo.animals', params: {}, options })
        expect(
            rowsKeyOf({
                reportId: 'r1',
                source: 'zoo.animals',
                params: { day: 'x' },
                options: { ...options, expandAll: true },
            })
        ).toBe(key)
        expect(rowsKeyOf({ reportId: 'r2', source: 'zoo.animals', params: {}, options })).not.toBe(
            key
        )
    })

    it('changes with a draft spec’s rows but not with its display or options', () => {
        const key = rowsKeyOf({ spec, params: {}, options })
        const display = { layouts: [{ width: 'mobile' as const, tracks: 1, cells: [] }] }
        expect(rowsKeyOf({ spec: { ...spec, display }, params: {}, options })).toBe(key)
        expect(
            rowsKeyOf({ spec, params: {}, options: { ...options, cursor: 'c', limit: 200 } })
        ).toBe(key)
        const sorted = { ...spec, sort: [{ col: 'name', dir: 'desc' as const }] }
        expect(rowsKeyOf({ spec: sorted, params: {}, options })).not.toBe(key)
    })

    // R11: no sort keeps today's key, so no list resets; each sort is its own list.
    it('adds the reader’s sort to the key, and only the sort', () => {
        const desc = [{ col: 'amount', dir: 'desc' as const }]
        expect(rowsKeyOf({ reportId: 'r1', source: 'zoo.animals', params: {}, options })).toBe(
            'report:r1'
        )
        expect(
            rowsKeyOf({
                reportId: 'r1',
                source: 'zoo.animals',
                params: {},
                options: { ...options, sort: [] },
            })
        ).toBe('report:r1')
        const sorted = rowsKeyOf({
            reportId: 'r1',
            source: 'zoo.animals',
            params: {},
            options: { ...options, sort: desc },
        })
        expect(sorted).toBe('report:r1|sort:[{"col":"amount","dir":"desc"}]')
        expect(
            rowsKeyOf({
                reportId: 'r1',
                source: 'zoo.animals',
                params: {},
                options: { ...options, sort: [{ col: 'amount', dir: 'asc' }] },
            })
        ).not.toBe(sorted)
        expect(
            rowsKeyOf({
                reportId: 'r1',
                source: 'zoo.animals',
                params: {},
                options: {
                    ...options,
                    sort: desc,
                    expand: [['open']],
                    collapse: [['b']],
                    cursor: 'c',
                },
            })
        ).toBe(sorted)

        const draft = rowsKeyOf({ spec, params: {}, options })
        expect(draft).toBe(`spec:${JSON.stringify(spec)}`)
        expect(rowsKeyOf({ spec, params: {}, options: { ...options, sort: desc } })).toBe(
            `${draft}|sort:[{"col":"amount","dir":"desc"}]`
        )
    })
})

// F11: a fold keeps the reader's place, so a run whose only change is a fold
// knows it is the same run.
describe('foldKeyOf', () => {
    const options = { today: '2026-11-06' }

    it('is the same for bodies that differ only in their fold or page', () => {
        const key = foldKeyOf({ reportId: 'r1', source: 'zoo.animals', params: {}, options })
        for (const changed of [
            { expand: [['a']] },
            { expandAll: true },
            { collapse: [['b']] },
            { expandAll: true, collapse: [['b']] },
            { cursor: 'c', limit: 5 },
        ]) {
            expect(
                foldKeyOf({
                    reportId: 'r1',
                    source: 'zoo.animals',
                    params: {},
                    options: { ...options, ...changed },
                })
            ).toBe(key)
        }
    })

    it('changes with the report, its params, its sort and the day', () => {
        const key = foldKeyOf({ reportId: 'r1', source: 'zoo.animals', params: {}, options })
        expect(foldKeyOf({ reportId: 'r2', source: 'zoo.animals', params: {}, options })).not.toBe(
            key
        )
        expect(
            foldKeyOf({ reportId: 'r1', source: 'zoo.animals', params: { day: 'x' }, options })
        ).not.toBe(key)
        const sort = [{ col: 'amount', dir: 'desc' as const }]
        expect(
            foldKeyOf({
                reportId: 'r1',
                source: 'zoo.animals',
                params: {},
                options: { ...options, sort },
            })
        ).not.toBe(key)
        expect(
            foldKeyOf({
                reportId: 'r1',
                source: 'zoo.animals',
                params: {},
                options: { today: '2026-11-07' },
            })
        ).not.toBe(key)
    })
})

describe('runFirstPage', () => {
    const body = {
        reportId: 'r1',
        source: 'zoo.animals',
        params: {},
        options: { today: '2026-11-06' },
    }
    const row = (id: string, kind: ResultRow['kind'] = 'detail'): ResultRow => ({
        id,
        kind,
        depth: 0,
        label: id,
        cells: {},
    })
    const result = (rows: ResultRow[], next: string): RunResult => ({
        columns: [],
        rows,
        notices: [],
        topics: [],
        page: next ? { next, size: rows.length } : null,
        params: [],
        headerLines: [],
    })
    const sentOptions = () =>
        send.mock.calls.map(([request]) => {
            const { limit, cursor } = ((request as SentRequest).body as RunBody).options
            return { limit, cursor }
        })

    it('asks for one page of the usual size when there is no target', async () => {
        send.mockReset()
        send.mockResolvedValueOnce(result([row('d:1')], 'c1'))
        await expect(runFirstPage(server.fetch, body, 0)).resolves.toEqual({
            kind: 'ok',
            result: result([row('d:1')], 'c1'),
        })
        expect(sentOptions()).toEqual([{ limit: RUN_PAGE_SIZE, cursor: undefined }])
    })

    // A server that answers fewer rows than asked (here 2 a page) is followed page
    // by page until the target's rows (as a page counts them) are in, and the pages
    // become one.
    // J1a: the target counts group, opening and subtotal rows too.
    it('joins pages until it holds the target rows, then follows the last cursor', async () => {
        send.mockReset()
        send.mockResolvedValueOnce(result([row('g:a', 'group'), row('d:1'), row('d:2')], 'c1'))
            .mockResolvedValueOnce(result([row('d:3'), row('d:4'), row('total', 'total')], 'c2'))
            .mockResolvedValueOnce(result([row('d:5')], ''))
        const outcome = await runFirstPage(server.fetch, body, 4)
        expect(outcome.kind === 'ok' && outcome.result.rows.map(r => r.id)).toEqual([
            'g:a',
            'd:1',
            'd:2',
            'd:3',
            'd:4',
            'total',
        ])
        expect(outcome.kind === 'ok' && outcome.result.page).toEqual({ next: 'c2', size: 3 })
        expect(sentOptions()).toEqual([
            { limit: RUN_PAGE_SIZE, cursor: undefined },
            { limit: RUN_PAGE_SIZE, cursor: 'c1' },
        ])
    })

    // J1a: a page's limit counts group, opening, detail and subtotal rows, so the
    // reader's place counts them too; Total and computed rows never count.
    it('counts the rows a page limit counts', () => {
        const page = result(
            [
                row('g:a', 'group'),
                row('opening:["a"]', 'opening'),
                row('d:1'),
                row('s:a', 'subtotal'),
                row('total:USD', 'total'),
                row('c:net', 'computed'),
            ],
            ''
        )
        expect(pageRowCount(page)).toBe(4)
    })

    // A pin (it passes before this task too): a grouped page that ends between
    // groups (after a subtotal row) joins the next page with no group or subtotal
    // row twice, and the Total last. Page 2 repeats team a's subtotal row, as a page
    // read across a live change could, so the merge's dedupe is exercised.
    it('joins a grouped page that ends between groups', async () => {
        send.mockReset()
        send.mockResolvedValueOnce(
            result(
                [row('g:a', 'group'), row('d:1'), row('s:a', 'subtotal'), row('total', 'total')],
                'c1'
            )
        ).mockResolvedValueOnce(
            result(
                [
                    row('s:a', 'subtotal'),
                    row('g:b', 'group'),
                    row('d:2'),
                    row('s:b', 'subtotal'),
                    row('total', 'total'),
                ],
                ''
            )
        )
        const outcome = await runFirstPage(server.fetch, body, 5)
        expect(outcome.kind === 'ok' && outcome.result.rows.map(r => r.id)).toEqual([
            'g:a',
            'd:1',
            's:a',
            'g:b',
            'd:2',
            's:b',
            'total',
        ])
    })

    // With every group closed a page is all group rows: the target counts them.
    it('joins pages of closed groups until it holds the target rows', async () => {
        send.mockReset()
        send.mockResolvedValueOnce(result([row('g:a', 'group'), row('g:b', 'group')], 'c1'))
            .mockResolvedValueOnce(result([row('g:c', 'group'), row('g:d', 'group')], 'c2'))
            .mockResolvedValueOnce(result([row('g:e', 'group')], ''))
        const outcome = await runFirstPage(server.fetch, body, 4)
        expect(outcome.kind === 'ok' && outcome.result.rows.map(r => r.id)).toEqual([
            'g:a',
            'g:b',
            'g:c',
            'g:d',
        ])
        expect(send).toHaveBeenCalledTimes(2)
    })

    it('asks for as many rows as it still needs, up to the server’s 1,000', async () => {
        send.mockReset()
        send.mockResolvedValueOnce(result([row('d:1')], 'c1'))
        send.mockResolvedValueOnce(result([row('d:2')], ''))
        await runFirstPage(server.fetch, body, 1500)
        expect(sentOptions()).toEqual([
            { limit: 1000, cursor: undefined },
            { limit: 1000, cursor: 'c1' },
        ])
    })

    it('stops at the end of the run, and returns a refusal as it comes', async () => {
        send.mockReset()
        send.mockResolvedValueOnce(result([row('d:1')], ''))
        const outcome = await runFirstPage(server.fetch, body, 400)
        expect(outcome.kind === 'ok' && outcome.result.rows.map(r => r.id)).toEqual(['d:1'])
        expect(send).toHaveBeenCalledTimes(1)

        send.mockReset()
        send.mockResolvedValueOnce(result([row('d:1')], 'c1'))
        send.mockResolvedValueOnce(refusedAnswer(408))
        await expect(runFirstPage(server.fetch, body, 400)).resolves.toEqual({ kind: 'timeout' })
    })

    // Expand all from closed groups: no detail rows were in view, so the reader's
    // place is the last group row; the pages join until they hold it.
    it('joins pages until it holds the row it must keep, even with no detail target', async () => {
        send.mockReset()
        send.mockResolvedValueOnce(result([row('g:a', 'group'), row('d:1'), row('d:2')], 'c1'))
            .mockResolvedValueOnce(result([row('d:3'), row('g:b', 'group'), row('d:4')], 'c2'))
            .mockResolvedValueOnce(result([row('d:5')], ''))
        const outcome = await runFirstPage(server.fetch, body, 0, undefined, 'g:b')
        expect(outcome.kind === 'ok' && outcome.result.rows.map(r => r.id)).toEqual([
            'g:a',
            'd:1',
            'd:2',
            'd:3',
            'g:b',
            'd:4',
        ])
        expect(outcome.kind === 'ok' && outcome.result.page).toEqual({ next: 'c2', size: 3 })
        expect(send).toHaveBeenCalledTimes(2)
    })

    // J1a: the target counts group, opening and subtotal rows too (page 1 counts 2).
    it('keeps joining past the row it must keep until the target is in', async () => {
        send.mockReset()
        send.mockResolvedValueOnce(result([row('g:a', 'group'), row('d:1')], 'c1'))
            .mockResolvedValueOnce(result([row('d:2')], 'c2'))
            .mockResolvedValueOnce(result([row('d:3')], ''))
        const outcome = await runFirstPage(server.fetch, body, 3, undefined, 'g:a')
        expect(outcome.kind === 'ok' && outcome.result.rows.map(r => r.id)).toEqual([
            'g:a',
            'd:1',
            'd:2',
        ])
        expect(send).toHaveBeenCalledTimes(2)
    })

    // The first page is the usual one, as a fold at the top of the report needs no
    // more. Once a page has come and only the row is missing, each request asks for
    // the server's most, so a fold far down the report takes few requests.
    it('asks for the server’s 1,000 rows a request while it looks for the row it must keep', async () => {
        send.mockReset()
        send.mockResolvedValueOnce(result([row('g:a', 'group'), row('d:1'), row('d:2')], 'c1'))
            .mockResolvedValueOnce(result([row('d:3'), row('g:b', 'group')], 'c2'))
            .mockResolvedValueOnce(result([row('d:4')], ''))
        await runFirstPage(server.fetch, body, 0, undefined, 'g:b')
        expect(sentOptions()).toEqual([
            { limit: RUN_PAGE_SIZE, cursor: undefined },
            { limit: 1000, cursor: 'c1' },
        ])

        send.mockReset()
        send.mockResolvedValueOnce(result([row('g:a', 'group'), row('d:1'), row('d:2')], 'c1'))
            .mockResolvedValueOnce(result([row('d:3'), row('g:b', 'group')], 'c2'))
            .mockResolvedValueOnce(result([row('d:4')], ''))
        await runFirstPage(server.fetch, body, 2, undefined, 'g:b')
        expect(sentOptions()).toEqual([
            { limit: RUN_PAGE_SIZE, cursor: undefined },
            { limit: 1000, cursor: 'c1' },
        ])
    })

    it('stops at the end of the run when the row it must keep never comes', async () => {
        send.mockReset()
        send.mockResolvedValueOnce(
            result([row('g:a', 'group'), row('d:1')], 'c1')
        ).mockResolvedValueOnce(result([row('d:2')], ''))
        const outcome = await runFirstPage(server.fetch, body, 0, undefined, 'g:gone')
        expect(outcome.kind === 'ok' && outcome.result.rows.map(r => r.id)).toEqual([
            'g:a',
            'd:1',
            'd:2',
        ])
        expect(send).toHaveBeenCalledTimes(2)
    })
})

describe('lastGroupRowOf', () => {
    const rowOf = (id: string, kind: ResultRow['kind']): ResultRow => ({
        id,
        kind,
        depth: 0,
        label: id,
        cells: {},
    })
    const resultOf = (rows: ResultRow[]): RunResult => ({
        columns: [],
        rows,
        notices: [],
        topics: [],
        page: null,
        params: [],
        headerLines: [],
    })

    it('reads the last group row across the pages, in document order', () => {
        expect(
            lastGroupRowOf([
                resultOf([rowOf('g:a', 'group'), rowOf('d:1', 'detail')]),
                resultOf([rowOf('g:b', 'group'), rowOf('s:b', 'subtotal')]),
                resultOf([rowOf('d:2', 'detail'), rowOf('total', 'total')]),
            ])
        ).toBe('g:b')
    })

    it('is undefined when no page has a group row', () => {
        expect(lastGroupRowOf([resultOf([rowOf('d:1', 'detail')])])).toBeUndefined()
        expect(lastGroupRowOf([])).toBeUndefined()
    })
})

describe('groupRowAt', () => {
    const rowOf = (id: string, kind: ResultRow['kind']): ResultRow => ({
        id,
        kind,
        depth: 0,
        label: id,
        cells: {},
    })
    const resultOf = (rows: ResultRow[]): RunResult => ({
        columns: [],
        rows,
        notices: [],
        topics: [],
        page: null,
        params: [],
        headerLines: [],
    })
    const pages = [
        resultOf([rowOf('g:a', 'group'), rowOf('d:1', 'detail')]),
        resultOf([rowOf('s:a', 'subtotal'), rowOf('g:b', 'group'), rowOf('d:2', 'detail')]),
        resultOf([rowOf('g:c', 'group'), rowOf('total', 'total')]),
    ]

    it('is the row itself when it is a group row', () => {
        expect(groupRowAt(pages, 'g:b')).toBe('g:b')
    })

    it('is the nearest group row above any other row, across the pages', () => {
        expect(groupRowAt(pages, 'd:1')).toBe('g:a')
        expect(groupRowAt(pages, 'd:2')).toBe('g:b')
        expect(groupRowAt(pages, 'total')).toBe('g:c')
    })

    it('is undefined for a row the pages do not hold, or one before any group', () => {
        expect(groupRowAt(pages, 'g:gone')).toBeUndefined()
        expect(groupRowAt(pages, undefined)).toBeUndefined()
        expect(groupRowAt([resultOf([rowOf('d:1', 'detail')])], 'd:1')).toBeUndefined()
    })
})

describe('refusalSortProblem', () => {
    // R8: a refusal of the reader's sort is offered "Clear sort".
    it('is the message of the first problem under options.sort', () => {
        expect(
            refusalSortProblem([
                { path: 'columns.0.id', code: 'invalid', message: 'not this one' },
                {
                    path: 'options.sort.0.col',
                    code: 'unknown_column',
                    message: 'the report has no column "nosuch"',
                },
            ])
        ).toBe('the report has no column "nosuch"')
        expect(
            refusalSortProblem([
                {
                    path: 'options.sort',
                    code: 'invalid',
                    message: 'a pivot report has no opened rows to sort',
                },
            ])
        ).toBe('a pivot report has no opened rows to sort')
    })

    it('is null for any other refusal', () => {
        expect(refusalSortProblem([])).toBeNull()
        expect(
            refusalSortProblem([
                { path: 'options.sorted', code: 'invalid', message: 'x' },
                { path: 'source', code: 'unknown_source', message: 'y' },
            ])
        ).toBeNull()
    })
})

describe("the reader's time zone (T2)", () => {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    const empty: RunResult = {
        columns: [],
        rows: [],
        notices: [],
        topics: [],
        headerLines: [],
        page: null,
        params: [],
    }

    it('rides on every run, outside the rows and fold keys', async () => {
        send.mockReset()
        send.mockResolvedValueOnce(empty)
        const body: RunBody = {
            reportId: 'r1',
            source: 'zoo.animals',
            params: {},
            options: { today: '2026-11-06' },
        }
        await runReport(server.fetch, body)
        const sent = sentRequest(0).body as RunBody
        expect(sent.options.zone).toEqual(zoneOf(zone))
        expect(sent.options.today).toBe('2026-11-06')
        // Read once per app start (R3): the zone never splits a cached run.
        expect(body.options.zone).toBeUndefined()
        expect(rowsKeyOf(body)).toBe('report:r1')
        expect(foldKeyOf(body)).not.toContain('zone')
    })

    it('rides on every param-options request', async () => {
        send.mockReset()
        send.mockResolvedValueOnce({ options: [], groups: [] })
        const body: ParamOptionsBody = {
            reportId: 'r1',
            source: 'zoo.animals',
            param: 'accounts',
            today: '2026-11-01',
        }
        await fetchParamOptions(server.fetch, body)
        const sent = sentRequest(0).body as ParamOptionsBody
        expect(sent.zone).toEqual(zoneOf(zone))
        expect(body.zone).toBeUndefined()
    })
})

describe('a run', () => {
    const body: RunBody = {
        reportId: 'r1',
        source: 'zoo.animals',
        params: {},
        options: { today: '2026-12-07' },
        query: { pen: 'north' },
    }

    it('posts to the route of the package, with the query in the body and no source', async () => {
        send.mockResolvedValueOnce({ rows: [] })
        await runReport(server.fetch, body)
        const request = sentRequest(-1)
        expect(request).toMatchObject({
            path: '/api/zoo/reports/run',
            method: 'POST',
            repeatable: true,
        })
        expect(request.body).toEqual({
            reportId: 'r1',
            params: {},
            options: { today: '2026-12-07', zone: zoneOf(readerTimeZone()) },
            query: { pen: 'north' },
        })
    })

    it('gives two bodies that differ only by query two rows keys', () => {
        expect(rowsKeyOf({ ...body, query: { pen: 'north' } })).not.toBe(
            rowsKeyOf({ ...body, query: { pen: 'south' } })
        )
    })
})
