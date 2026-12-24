// The routes of the speed gate: a run of a report as the new engine does it, with the recorded statements of the Go
// engine. Pure: the package gives its own `routes`, so each read is in the collections and the rules of the package.
import type { Fragment, Read, RouteContext, routes, SqlValue } from 'ferrobase:server'
import { SHEET_PIECES, sheetStatement } from './sheet'
import { detailStatement, groupStatement, type Run } from './statements'

type Row = Record<string, SqlValue>
type Cell = string | number | boolean | null

interface Column {
    id: string
    label: string
    type: 'relation' | 'date' | 'text' | 'select' | 'number' | 'bool' | 'money'
    isLabelled?: boolean
    hasTone?: boolean
}

const COLUMNS: Column[] = [
    { id: 'account', label: 'Account', type: 'relation', isLabelled: true },
    { id: 'date', label: 'Date', type: 'date' },
    { id: 'entry', label: 'Entry', type: 'relation', isLabelled: true },
    { id: 'memo', label: 'Memo', type: 'text' },
    { id: 'type', label: 'Type', type: 'select' },
    { id: 'position', label: 'Position', type: 'number' },
    { id: 'posted', label: 'Posted', type: 'bool' },
    { id: 'debit', label: 'Debit', type: 'money', hasTone: true },
    { id: 'credit', label: 'Credit', type: 'money' },
    { id: 'balance', label: 'Balance', type: 'money' },
]

/** The names of the values in a row. The tone is the value after those of the columns. */
const PLANS = COLUMNS.map((column, i) => ({
    ...column,
    value: `v${i}`,
    labelValue: `vl${i}`,
    carried: `vcur${i}`,
    mixed: `vmx${i}`,
    labelCell: `${column.id}@label`,
    currencyCell: `${column.id}@currency`,
    toneCell: `${column.id}@tone`,
}))
const TONE = `v${COLUMNS.length}`

function cellsOf(row: Row): Record<string, Cell> {
    const cells: Record<string, Cell> = {}
    for (const plan of PLANS) {
        const value = row[plan.value] ?? null
        cells[plan.id] = plan.type === 'bool' && value !== null ? value !== 0 : (value as Cell)
        if (plan.type === 'money' && (row[plan.mixed] ?? null) === null) {
            cells[plan.currencyCell] = (row[plan.carried] ?? row.ck0 ?? null) as Cell
        }
        if (plan.isLabelled) cells[plan.labelCell] = (row[plan.labelValue] ?? null) as Cell
        if (plan.hasTone && row[TONE] === 1) cells[plan.toneCell] = 'warning'
    }
    return cells
}

const keyOf = (row: Row) => JSON.stringify([row.k0, row.ck0])

const groupsOf = (rows: Row[]) => rows.filter(row => row.z_level === 1)

const orderOf = (groups: Row[]) => JSON.stringify(groups.map(row => [row.k0, row.ck0]))

/** The rows of one page: `most` of them, without the totals. */
function pageOf(all: Row[], details: Row[], most: number) {
    const rows: Record<string, unknown>[] = []
    let next = 0
    let hasNext = false
    for (const group of groupsOf(all)) {
        if (rows.length >= most) {
            hasNext = true
            break
        }
        const key = keyOf(group)
        const id = `g:${key}`
        const groupKey = [group.k0, group.ck0]
        const label = String(group.z_label ?? '(none)')
        rows.push({
            id,
            kind: 'group',
            depth: 0,
            level: 1,
            label,
            groupKey,
            expanded: true,
            canExpand: true,
            cells: cellsOf(group),
        })
        for (; next < details.length && rows.length < most; next++) {
            const row = details[next] as Row
            if (keyOf(row) !== key) break
            const cells = cellsOf(row)
            rows.push({
                id: `d:${row.z_id}`,
                kind: 'detail',
                depth: 1,
                label: cells['account@label'],
                labelColumn: 'account',
                section: id,
                cells,
            })
        }
        const following = details[next]
        if (rows.length >= most || (following !== undefined && keyOf(following) === key)) {
            hasNext = true
            break
        }
        rows.push({
            id: `s:${key}`,
            kind: 'subtotal',
            depth: 0,
            level: 1,
            label: `Total ${label}`,
            section: id,
            groupKey,
            cells: cellsOf(group),
        })
    }
    for (const total of all.filter(row => row.z_level === 0)) {
        const id = `total:${JSON.stringify([total.ck0])}`
        rows.push({ id, kind: 'total', depth: 0, label: 'Total', cells: cellsOf(total) })
    }
    return { columns: COLUMNS, rows, page: { hasNext } }
}

const PAGE = 200

async function screen(read: Read, run: Omit<Run, 'limit'>) {
    const given = { ...run, limit: PAGE + 1 }
    const groups = await read.all<Row>(groupStatement(read, given))
    const order = orderOf(groupsOf(groups))
    const details = await read.all<Row>(detailStatement(read, given, order))
    return pageOf(groups, details, PAGE)
}

const DOLLARS = 100

function money(cents: number) {
    const whole = Math.abs(cents)
    const rest = String(whole % DOLLARS).padStart(2, '0')
    return `${cents < 0 ? '-' : ''}${Math.floor(whole / DOLLARS)}.${rest}`
}

/** A text that a spreadsheet does not run as a formula, in quotes where the format needs them. */
function csvText(text: string) {
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
    return /[",\r\n]|^ /.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

function csvCell(plan: (typeof PLANS)[number], cells: Record<string, Cell>) {
    const value = cells[plan.isLabelled ? plan.labelCell : plan.id] ?? null
    if (value === null) return ''
    if (plan.type === 'money') return money(Number(value))
    if (plan.type === 'bool') return value ? 'TRUE' : 'FALSE'
    if (plan.type === 'select') {
        const text = String(value)
        return csvText(text.charAt(0).toUpperCase() + text.slice(1))
    }
    return typeof value === 'number' ? String(value) : csvText(String(value))
}

const csvLine = (label: string, cells: Record<string, Cell>) =>
    `${[csvText(label), ...PLANS.slice(1).map(plan => csvCell(plan, cells))].join()}\r\n`

const HEADING = `\uFEFF${COLUMNS.map(({ label }) => csvText(label)).join()}\r\n`

/** The most rows of a file, and two more to see that there are more. */
const FILE_ROWS = 50_002
const BATCH = 1_000

/** Where a run stops, for the split of its time. */
type Upto = 'rows' | 'cells' | 'keys' | 'text' | 'answer'

/** Gives the text of the file in the order of the report, one batch of rows at a time. */
function writer(all: Row[], upto: Upto) {
    const groups = groupsOf(all)
    let at = -1
    let key = ''
    const total = (row: Row, label: string) => csvLine(label, cellsOf(row))
    const labelOf = (row: Row | undefined) => String(row?.z_label ?? '(none)')

    /** Ends the open group, and starts each next one up to the group `wanted`. No `wanted` is the end of the file. */
    function moveTo(wanted?: string) {
        let text = ''
        while (key !== wanted) {
            const open = groups[at]
            if (open !== undefined) text += total(open, `Total ${labelOf(open)}`)
            const next = groups[++at]
            if (next === undefined) return text
            key = keyOf(next)
            // A group row that is open has no figures: they are in its subtotal
            text += csvLine(labelOf(next), {})
        }
        return text
    }

    return {
        batch(rows: Row[]) {
            if (upto === 'rows') return ''
            const lines: string[] = []
            for (const row of rows) {
                const cells = cellsOf(row)
                if (upto === 'cells') continue
                const own = keyOf(row)
                if (upto === 'keys') continue
                if (own !== key) lines.push(moveTo(own))
                lines.push(csvLine(String(cells['account@label']), cells))
            }
            return lines.join('')
        },
        end() {
            if (upto !== 'text' && upto !== 'answer') return ''
            const totals = all.filter(row => row.z_level === 0)
            return moveTo() + totals.map(row => total(row, 'Total')).join('')
        },
    }
}

/** Reads the whole report, and gives each text to `take`. `wait` is the time for the batches, and `own` is ours. */
async function exportRun(read: Read, upto: Upto, take: (text: string) => Promise<void> | void) {
    const run = { limit: FILE_ROWS }
    const groups = await read.all<Row>(groupStatement(read, run))
    const file = writer(groups, upto)
    if (upto === 'text' || upto === 'answer') await take(HEADING)
    const statement = detailStatement(read, run, orderOf(groupsOf(groups)))
    let rows = 0
    let wait = 0
    let own = 0
    let last = Date.now()
    for await (const batch of read.stream<Row>(statement, { batch: BATCH })) {
        const start = Date.now()
        wait += start - last
        rows += batch.length
        await take(file.batch(batch))
        last = Date.now()
        own += last - start
    }
    await take(file.end())
    return { rows, wait, own }
}

/** The body asks for the next text when the client took the last one, so the file is never in memory as a whole. */
function exportBody(ctx: RouteContext): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder()
    let wanted = Promise.withResolvers<void>()
    let made = Promise.withResolvers<string | null>()
    let isCancelled = false
    const run = ctx.db.read(read =>
        exportRun(read, 'answer', async text => {
            await wanted.promise
            wanted = Promise.withResolvers()
            if (isCancelled) throw new Error('the client stopped the download')
            made.resolve(text)
        })
    )
    // `pull` gives the error to the client
    run.catch(() => undefined)
    return new ReadableStream({
        async pull(controller) {
            made = Promise.withResolvers()
            run.then(
                () => made.resolve(null),
                error => made.reject(error)
            )
            wanted.resolve()
            const text = await made.promise
            if (text === null) controller.close()
            else controller.enqueue(encoder.encode(text))
        },
        cancel() {
            isCancelled = true
            wanted.resolve()
        },
    })
}

/** The totals of each account, which the covering index of the source is for. */
const totalsStatement = (read: Read, from: string, to: string) => read.sql`
    SELECT account, currency, sum(debit) AS debit, sum(credit) AS credit, count(*) AS n
    FROM ${read.table('zoo/ledger_lines')}
    WHERE date >= ${from} AND date <= ${to} AND posted = ${true}
    GROUP BY account, currency ORDER BY account, currency`

/** The small statements of a run of a report beside the large one. */
const SMALL = 7

async function sheet(read: Read) {
    const day = '2026-11-18'
    for (let i = 0; i < SMALL; i++) {
        const before = `20${20 + i}-11-18`
        await read.all(read.sql`SELECT ${day} AS h0, ${before} AS h1, substr(${day}, 1, 7) AS o0`)
    }
    return read.all(sheetStatement(read))
}

const count = (read: Read, statement: Fragment) =>
    read.sql`SELECT count(*) AS n FROM (${statement})`

/** The build of the text of the statement with strings only, for the comparison with fragments. */
function sheetText() {
    const read = {
        sql: (text: TemplateStringsArray) => text.join('?'),
        table: (name: string) => name,
        join: (parts: string[], separator: string) => parts.join(separator),
    }
    return String(sheetStatement(read as unknown as Read))
}

const timed = async (run: () => unknown) => {
    const start = Date.now()
    await run()
    return Date.now() - start
}

const BUILDS = 10

export function provideGate(server: { routes: typeof routes }) {
    const given = (request: Request) => new URL(request.url).searchParams
    const runOf = (query: URLSearchParams): Omit<Run, 'limit'> => ({
        from: query.get('from') ?? undefined,
        to: query.get('to') ?? undefined,
        accounts: query.get('accounts') ?? undefined,
    })

    server.routes.get('/gate/screen', async (request, ctx) => {
        const run = runOf(given(request))
        return Response.json(await ctx.db.read(read => screen(read, run)))
    })

    // The statements alone: their rows do not come into the engine of JavaScript
    server.routes.get('/gate/screen-sql', async (request, ctx) => {
        const run = { ...runOf(given(request)), limit: PAGE + 1 }
        const answer = await ctx.db.read(async read => {
            const groups = await read.all<Row>(groupStatement(read, run))
            const order = orderOf(groupsOf(groups))
            return {
                group: await timed(() => read.all(count(read, groupStatement(read, run)))),
                detail: await timed(() => read.all(count(read, detailStatement(read, run, order)))),
            }
        })
        return Response.json(answer)
    })

    // The parts of the call of a screen, on the clock of the route
    server.routes.get('/gate/screen-part', async (request, ctx) => {
        const run = { ...runOf(given(request)), limit: PAGE + 1 }
        const start = Date.now()
        const marks = await ctx.db.read(async read => {
            const opened = Date.now()
            const groups = await read.all<Row>(groupStatement(read, run))
            const order = orderOf(groupsOf(groups))
            const grouped = Date.now()
            const details = await read.all<Row>(detailStatement(read, run, order))
            const detailed = Date.now()
            const text = JSON.stringify(pageOf(groups, details, PAGE))
            return {
                open: opened - start,
                group: grouped - opened,
                detail: detailed - grouped,
                page: Date.now() - detailed,
                characters: text.length,
            }
        })
        return Response.json({ ...marks, route: Date.now() - start })
    })

    // The plan of each statement, with the rules of the reader
    server.routes.get('/gate/plan', async (request, ctx) => {
        const query = given(request)
        const run = { ...runOf(query), limit: Number(query.get('limit') ?? PAGE + 1) }
        const planOf = async (read: Read, statement: Fragment) =>
            (await read.explain(statement)).map(({ id, parent, detail }) => [id, parent, detail])
        const plans = await ctx.db.read(async read => {
            if (query.has('sheet')) return { sheet: await planOf(read, sheetStatement(read)) }
            const groups = await read.all<Row>(groupStatement(read, run))
            const order = orderOf(groupsOf(groups))
            return {
                group: await planOf(read, groupStatement(read, run)),
                detail: await planOf(read, detailStatement(read, run, order)),
            }
        })
        return Response.json(plans)
    })

    server.routes.get(
        '/gate/export',
        (_request, ctx) =>
            new Response(exportBody(ctx), {
                headers: { 'content-type': 'text/csv; charset=utf-8' },
            }),
        { stream: true }
    )

    server.routes.get('/gate/export-part', async (request, ctx) => {
        const upto = (given(request).get('upto') ?? 'rows') as Upto
        const start = Date.now()
        const part = await ctx.db.read(read => exportRun(read, upto, () => undefined))
        return Response.json({ ...part, ms: Date.now() - start })
    })

    server.routes.get('/gate/export-sql', async (_request, ctx) => {
        const answer = await ctx.db.read(async read => {
            const run = { limit: FILE_ROWS }
            const groups = await read.all<Row>(groupStatement(read, run))
            const order = orderOf(groupsOf(groups))
            return {
                group: await timed(() => read.all(count(read, groupStatement(read, run)))),
                detail: await timed(() => read.all(count(read, detailStatement(read, run, order)))),
            }
        })
        return Response.json(answer)
    })

    server.routes.get('/gate/totals', async (request, ctx) => {
        const { from = '', to = '' } = runOf(given(request))
        return Response.json(await ctx.db.read(read => read.all(totalsStatement(read, from, to))))
    })

    server.routes.get('/gate/sheet', async (_request, ctx) =>
        Response.json(await ctx.db.read(sheet))
    )

    server.routes.get('/gate/sheet-part', async (_request, ctx) => {
        const answer = await ctx.db.read(async read => ({
            pieces: SHEET_PIECES,
            characters: sheetText().length,
            tenTrees: await timed(() => {
                for (let i = 0; i < BUILDS; i++) sheetStatement(read)
            }),
            tenTexts: await timed(() => {
                for (let i = 0; i < BUILDS; i++) sheetText()
            }),
            // The prepare of the statement, with no run
            explain: await timed(() => read.explain(sheetStatement(read))),
            run: await timed(() => read.all(sheetStatement(read))),
        }))
        return Response.json(answer)
    })

    // How many rows one call can write
    server.routes.post('/gate/fill', async (request, ctx) => {
        const { count: rows, entry, account } = await request.json()
        const start = Date.now()
        await ctx.admin.db.batch(
            Array.from({ length: rows }, (_, i) => ({
                create: 'zoo/ledger_lines',
                record: {
                    company: 'c1',
                    branch: 'b1',
                    entry,
                    account,
                    date: '2030-01-01',
                    debit: i,
                    credit: 0,
                    currency: 'USD',
                    position: i,
                    posted: true,
                },
            }))
        )
        return Response.json({ rows, ms: Date.now() - start })
    })

    server.routes.get('/gate/nothing', () => new Response(null, { status: 204 }))
}
