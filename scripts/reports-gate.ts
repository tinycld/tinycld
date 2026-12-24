// Prepares, checks and measures the speed gate. See docs/v1/reports-baseline.md.
//
//   node scripts/reports-gate.ts prepare <work> [small]   makes the apps and fills the databases
//   node scripts/reports-gate.ts check <work>             compares each answer with the one of the Go engine, and takes no time
//   node scripts/reports-gate.ts measure <work> <runs> [case …]    writes <work>/results.jsonl
//   node scripts/reports-gate.ts fill-rate <work>         the rate of a fill through a route

import type { Read } from 'ferrobase:server'
import { type ChildProcess, execFile, execFileSync, spawn } from 'node:child_process'
import {
    appendFileSync,
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { loadavg } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import {
    detailStatement,
    groupStatement,
    type Run,
} from '../docs/v1/reports-baseline/gate/core/statements.ts'
import { benchLedger, writeBulk } from '../packages/core/server/internal/reports/testing/bulk.ts'

const ROOT = resolve(import.meta.dirname, '..')
const FILES = join(ROOT, 'docs/v1/reports-baseline/gate')
const BINARY = process.env.FERROBASE_BIN ?? resolve(ROOT, '../ferrobase/ferrobase')
/** The databases and the answers of the Go engine. */
const GO = process.env.GO_DATA ?? ''
const [command = '', workArg = '', option = '', ...only] = process.argv.slice(2)
const WORK = resolve(workArg)
const EMAIL = 'ann@zoo.test'
const PASSWORD = 'only for the speed gate'

const READER_ENV = { ...process.env, FERROBASE_HTTP_PUBLIC_URL: 'http://127.0.0.1' }

function ferrobase(args: string[], input?: string) {
    return execFileSync(BINARY, args, {
        encoding: 'utf8',
        env: READER_ENV,
        input: input ?? '',
        maxBuffer: 2 ** 28,
    })
}

// The apps -----------------------------------------------------------------------------------------------------------

const VARIANTS = {
    /** The rule names one field of the row, and the ledger has its covering index. */
    grant: (schema: string) => schema,
    /** The rule names two fields of the row: a correlated `_exists`. */
    barrier: (schema: string) => replaced(schema, 'byGrant // RULE', 'byBarrier // RULE'),
    nocover: (schema: string) => {
        const lines = schema.split('\n')
        const kept = lines.filter(line => !line.includes('// COVERING'))
        if (kept.length !== lines.length - 1) throw new Error('the schema has no covering index')
        return kept.join('\n')
    },
    /** The book tables have an index of the field that the rule names, and no covering index. */
    bookindex: (schema: string) =>
        replaced(schema, 'isCovered = true // FORM', 'isCovered = false // FORM'),
    /** 19 more companies with small data, which the reader has no grant for. */
    companies: (schema: string) => schema,
}
type Variant = keyof typeof VARIANTS

function replaced(text: string, from: string, to: string) {
    if (!text.includes(from)) throw new Error(`the schema has no "${from}"`)
    return text.replace(from, to)
}

const appOf = (variant: Variant) => join(WORK, 'apps', variant, 'app')
const buildOf = (variant: Variant) => join(WORK, 'apps', variant, 'build')

function makeApp(variant: Variant) {
    const app = appOf(variant)
    mkdirSync(join(app, 'packages'), { recursive: true })
    for (const path of [
        'package.json',
        'tsconfig.json',
        'users.ts',
        'migrations',
        'packages/core',
    ]) {
        cpSync(join(ROOT, path), join(app, path), { recursive: true })
    }
    symlinkSync(join(ROOT, 'node_modules'), join(app, 'node_modules'))
    symlinkSync(resolve(ROOT, '../ferrobase'), join(app, '../ferrobase'))
    // The web part of a scratch app is one empty page, as in `addPage` of `scratch-app.ts`
    const file = join(app, 'package.json')
    const { dependencies, ...rest } = JSON.parse(readFileSync(file, 'utf8'))
    delete dependencies.uniwind
    writeFileSync(file, JSON.stringify({ ...rest, dependencies }))
    mkdirSync(join(app, 'app'))
    writeFileSync(join(app, 'app/index.tsx'), 'export default () => null\n')

    cpSync(join(FILES, 'core'), join(app, 'packages/core/server/gate'), {
        recursive: true,
    })
    cpSync(join(FILES, 'zoo'), join(app, 'packages/zoo'), { recursive: true })
    const schema = join(app, 'packages/zoo/schema.ts')
    writeFileSync(schema, VARIANTS[variant](readFileSync(schema, 'utf8')))
    ferrobase(['types', '--app', app])
    ferrobase(['migrate', 'generate', '--package', 'zoo', '--name', 'init', '--app', app])
    ferrobase(['build', '--app', app, '--out', buildOf(variant)])
}

// The server ---------------------------------------------------------------------------------------------------------

interface Server {
    url: string
    token: () => string
    process: ChildProcess
    /** The newest part of the log. */
    log: () => string
    stop: () => Promise<void>
}

const freePort = () =>
    new Promise<number>((done, fail) => {
        const probe = createServer()
        probe.once('error', fail)
        probe.listen(0, '127.0.0.1', () => {
            const address = probe.address()
            const port = typeof address === 'object' && address !== null ? address.port : 0
            probe.close(() => done(port))
        })
    })

const running = new Set<ChildProcess>()
process.on('exit', () => {
    for (const child of running) child.kill('SIGTERM')
})
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => process.exit(130))
}

async function startServer(variant: Variant, data: string, flags: string[] = []): Promise<Server> {
    const port = await freePort()
    const url = `http://127.0.0.1:${port}`
    const args = ['serve', '--app', appOf(variant), '--prebuilt', buildOf(variant), '--data', data]
    const child = spawn(BINARY, [...args, '--port', String(port), '--public-url', url, ...flags], {
        env: { ...READER_ENV, FERROBASE_HTTP_PUBLIC_URL: url },
        stdio: ['ignore', 'pipe', 'pipe'],
    })
    running.add(child)
    let log = ''
    for (const stream of [child.stdout, child.stderr]) {
        stream.setEncoding('utf8').on('data', text => {
            log = (log + text).slice(-20_000)
        })
    }
    const ended = new Promise<void>(done => child.once('exit', () => done()))
    ended.then(() => running.delete(child))
    for (;;) {
        if (child.exitCode !== null) throw new Error(`the server did not start:\n${log}`)
        const answer = await fetch(`${url}/`).catch(() => null)
        await answer?.arrayBuffer()
        if (answer !== null && answer.status < 500) break
        await delay(100)
    }
    const token = () => {
        return ferrobase(['auth', 'token', '--data', data, '--user', EMAIL]).trim()
    }
    const stop = async () => {
        child.kill('SIGTERM')
        await ended
    }
    return { url, token, process: child, log: () => log, stop }
}

// The databases ------------------------------------------------------------------------------------------------------

const SETS = { screen: 'screen.db', export: 'export.db', sheet: 'sheet.db' }
type DataSet = keyof typeof SETS

const dataOf = (variant: Variant, set: DataSet) => join(WORK, 'data', `${variant}-${set}`)
const databaseOf = (data: string) => join(data, 'db/data.sqlite')

/** The rows of the small ledger of the Go tests, which have other ids in each database. */
const COPY_LEDGER = `
INSERT INTO zoo_ledger_accounts (id, number, full_name, type, detail_type, inactive)
    SELECT id, number, full_name, type, detail_type, inactive FROM go.zoo_ledger_accounts
    WHERE id NOT GLOB 'bacc*';
INSERT INTO zoo_ledger_entries (id, number, memo)
    SELECT id, number, memo FROM go.zoo_ledger_entries WHERE id NOT GLOB 'bent*';
INSERT INTO zoo_ledger_lines (id, entry, account, date, debit, credit, currency, position, posted)
    SELECT id, entry, account, date, debit, credit, currency, position, posted
    FROM go.zoo_ledger_lines WHERE id NOT GLOB 'blin*';`

const OWN_LEDGER = `
UPDATE zoo_ledger_accounts SET company = 'c1', branch = 'b1';
UPDATE zoo_ledger_entries SET company = 'c1', branch = 'b1';
UPDATE zoo_ledger_lines SET company = 'c1', branch = 'b1';`

const COPY_BOOK = `
INSERT INTO zoo_book_accounts
    (id, book, branch, number, name, full_name, type, detail_type)
    SELECT id, 'c1', 'b1', number, name, full_name, type, detail_type FROM go.books_accounts;
INSERT INTO zoo_book_account_balances
    (id, book, branch, account, period, month_start, currency, debit_total, credit_total)
    SELECT id, 'c1', 'b1', account, period, month_start, currency, debit_total, credit_total
    FROM go.books_account_balances;
INSERT INTO zoo_book_cash_basis_balances
    (id, book, branch, account, period, month_start, currency, debit_total, credit_total)
    SELECT id, 'c1', 'b1', account, period, month_start, currency, debit_total, credit_total
    FROM go.books_cash_basis_balances;
INSERT INTO zoo_book_journal_lines
    (id, book, branch, account, card_payment, credit, currency, customer, date, debit, doc_type, entry, memo, position,
    posted, vendor)
    SELECT id, 'c1', 'b1', account, card_payment, credit, currency, customer, date, debit, doc_type, entry, memo,
    position, posted, vendor FROM go.books_journal_lines;
INSERT INTO zoo_book_cash_basis_lines
    (id, book, branch, account, card_payment, credit, currency, customer, date, debit, doc_type, entry, memo, position,
    posted, vendor, payment_entry)
    SELECT id, 'c1', 'b1', account, card_payment, credit, currency, customer, date, debit, doc_type, entry, memo,
    position, posted, vendor, payment_entry FROM go.books_cash_basis_lines;`

const DIFFERENT = `
SELECT (SELECT count(*) FROM zoo_ledger_lines) - (SELECT count(*) FROM go.zoo_ledger_lines) AS lines,
    (SELECT count(*) FROM (
        SELECT id, entry, account, date, debit, credit, currency, position, posted
        FROM go.zoo_ledger_lines EXCEPT
        SELECT id, entry, account, date, debit, credit, currency, position, posted
        FROM zoo_ledger_lines)) AS line_values,
    (SELECT count(*) FROM (
        SELECT id, number, memo FROM go.zoo_ledger_entries EXCEPT
        SELECT id, number, memo FROM zoo_ledger_entries)) AS entry_values,
    (SELECT count(*) FROM (
        SELECT id, number, full_name, type, detail_type, inactive FROM go.zoo_ledger_accounts EXCEPT
        SELECT id, number, full_name, type, detail_type, inactive FROM zoo_ledger_accounts)) AS account_values`

/** Fills the closed database of a server. The rows have no change records, because no route wrote them. */
function fill(data: string, set: DataSet, lines: number, accounts: number) {
    const db = new DatabaseSync(databaseOf(data))
    // `immutable`: the read makes no file beside the saved database
    db.prepare('ATTACH DATABASE ? AS go').run(`file:${join(GO, SETS[set])}?immutable=1`)
    if (set === 'sheet') db.exec(COPY_BOOK)
    else {
        writeBulk(db, benchLedger({ lines, accounts }))
        db.exec(COPY_LEDGER)
        const different = Object.values(db.prepare(DIFFERENT).get() ?? {})
        if (different.some(n => n !== 0))
            throw new Error(`the rows are not those of Go: ${different}`)
        db.exec(OWN_LEDGER)
    }
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(EMAIL)
    db.prepare(
        "INSERT INTO zoo_access (id, user, company, branch, can_read) VALUES ('access000000001', ?, 'c1', 'b1', 1)"
    ).run(String(user?.id))
    db.exec('DETACH DATABASE go')
    db.exec('VACUUM')
    db.close()
}

/** The other companies have the first 1,000 lines, with their entries and all accounts. An id gets a prefix. */
const OTHER_COMPANIES = `
CREATE TEMP TABLE other AS
    WITH RECURSIVE n(n) AS (SELECT 2 UNION ALL SELECT n + 1 FROM n WHERE n < 20) SELECT n FROM n;
CREATE TEMP TABLE some_lines AS SELECT * FROM zoo_ledger_lines ORDER BY id LIMIT 1000;
CREATE TEMP TABLE some_entries AS
    SELECT * FROM zoo_ledger_entries WHERE id IN (SELECT entry FROM some_lines);
CREATE TEMP TABLE some_accounts AS SELECT * FROM zoo_ledger_accounts;
INSERT INTO zoo_ledger_accounts
    (id, number, full_name, type, detail_type, inactive, company, branch)
    SELECT n || '-' || id, number, full_name, type, detail_type, inactive, 'c' || n, 'b1'
    FROM other, some_accounts;
INSERT INTO zoo_ledger_entries (id, number, memo, company, branch)
    SELECT n || '-' || id, number, memo, 'c' || n, 'b1' FROM other, some_entries;
INSERT INTO zoo_ledger_lines
    (id, entry, account, date, debit, credit, currency, position, posted, company, branch)
    SELECT n || '-' || id, n || '-' || entry, n || '-' || account, date, debit, credit, currency,
        position, posted, 'c' || n, 'b1'
    FROM other, some_lines;`

const COMPANIES = `
SELECT count(DISTINCT company) AS companies, sum(company <> 'c1') AS lines_of_others
FROM zoo_ledger_lines`

async function addCompanies(data: string) {
    const db = new DatabaseSync(databaseOf(data))
    db.exec(OTHER_COMPANIES)
    process.stdout.write(`companies: ${JSON.stringify(db.prepare(COMPANIES).get())}\n`)
    db.close()
    // Its start makes the statistics of the planner
    const server = await startServer('companies', data)
    await server.stop()
}

async function makeData(variant: Variant, set: DataSet, lines: number, accounts: number) {
    const data = dataOf(variant, set)
    mkdirSync(join(WORK, 'data'), { recursive: true })
    const first = await startServer(variant, data)
    const user = ['--email', EMAIL, '--role', 'member', '--password-stdin']
    ferrobase(['auth', 'create-user', '--data', data, ...user], PASSWORD)
    await first.stop()
    fill(data, set, lines, accounts)
    // Its start makes the statistics of the planner
    const second = await startServer(variant, data)
    await second.stop()
    process.stdout.write(`${variant} ${set}: ${lines} lines\n`)
}

const copyData = (from: string, to: string) => execFileSync('cp', ['-c', '-R', from, to])

const DATABASES: [Variant, DataSet][] = [
    ['grant', 'screen'],
    ['grant', 'export'],
    ['grant', 'sheet'],
    ['barrier', 'screen'],
    ['barrier', 'export'],
    ['barrier', 'sheet'],
    ['nocover', 'screen'],
    ['bookindex', 'sheet'],
    ['companies', 'screen'],
]

async function prepare(isSmall: boolean) {
    if (existsSync(WORK)) throw new Error(`${WORK} is there: give a new directory`)
    for (const variant of Object.keys(VARIANTS) as Variant[]) makeApp(variant)
    const sizes = {
        screen: isSmall ? [50_000, 107] : [500_000, 107],
        export: [48_000, 270],
        sheet: [isSmall ? 10_000 : 500_000, 0],
    } as const
    for (const [variant, set] of DATABASES) {
        const [lines, accounts] = sizes[set]
        // Another rule or more rows change no table
        if (variant === 'barrier' || variant === 'companies')
            copyData(dataOf('grant', set), dataOf(variant, set))
        else await makeData(variant, set, lines, accounts)
        if (variant === 'companies') await addCompanies(dataOf(variant, set))
    }
}

// The cases ----------------------------------------------------------------------------------------------------------

const YEAR = { from: '2025-01-01', to: '2025-12-31' }
const MONTH = { from: '2025-03-01', to: '2025-03-31', accounts: '["bacc00000000054"]' }

const query = (values: Record<string, string>) => `?${new URLSearchParams(values)}`

interface Case {
    name: string
    set: DataSet
    path: string
    /** The bar of the whole call, in ms. */
    bar?: number
    /** The time of the engine of Go alone, in ms. */
    go?: number
    /** The other forms of the rule, the indexes or the data that the case also has. */
    forms?: Variant[]
    isPart?: boolean
    /** A part that also runs with 1 idle runtime. */
    isAlsoIdle?: boolean
}

const CASES: Case[] = [
    { name: 'nothing', set: 'screen', path: 'nothing' },
    {
        name: 'year',
        set: 'screen',
        path: `screen${query(YEAR)}`,
        bar: 2000,
        go: 1045,
        forms: ['barrier', 'nocover', 'companies'],
    },
    {
        name: 'month',
        set: 'screen',
        path: `screen${query(MONTH)}`,
        bar: 1000,
        go: 14,
        forms: ['barrier', 'nocover', 'companies'],
    },
    // For information: the books scale test has no limit for it
    { name: 'all-lines', set: 'screen', path: 'screen', forms: ['barrier'] },
    {
        name: 'totals-year',
        set: 'screen',
        path: `totals${query(YEAR)}`,
        forms: ['barrier', 'nocover'],
    },
    { name: 'year-part', set: 'screen', path: `screen-part${query(YEAR)}`, isPart: true },
    { name: 'all-lines-part', set: 'screen', path: 'screen-part', isPart: true },
    { name: 'year-sql', set: 'screen', path: `screen-sql${query(YEAR)}`, isPart: true },
    { name: 'month-sql', set: 'screen', path: `screen-sql${query(MONTH)}`, isPart: true },
    { name: 'all-lines-sql', set: 'screen', path: 'screen-sql', isPart: true },
    { name: 'export', set: 'export', path: 'export', bar: 5000, go: 1230, forms: ['barrier'] },
    { name: 'export-sql', set: 'export', path: 'export-sql', isPart: true },
    ...(['rows', 'cells', 'keys', 'text'] as const).map(
        (upto): Case => ({
            name: `export-${upto}`,
            set: 'export',
            path: `export-part?upto=${upto}`,
            isPart: true,
            isAlsoIdle: upto === 'rows',
        })
    ),
    {
        name: 'sheet',
        set: 'sheet',
        path: 'sheet',
        bar: 2000,
        go: 1027,
        forms: ['barrier', 'bookindex'],
    },
    { name: 'sheet-part', set: 'sheet', path: 'sheet-part', isPart: true, isAlsoIdle: true },
]

/** One call of a client, to the last byte. */
async function call(server: Server, token: string, path: string) {
    const start = performance.now()
    const answer = await fetch(`${server.url}/api/zoo/gate/${path}`, {
        headers: { authorization: `Bearer ${token}` },
    })
    const body = Buffer.from(await answer.arrayBuffer())
    const ms = performance.now() - start
    if (!answer.ok) throw new Error(`${path}: ${answer.status} ${body.toString().slice(0, 2000)}`)
    return { ms, body, encoding: answer.headers.get('content-encoding') }
}

const at = (sorted: number[], part: number) =>
    sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * part) - 1)] ?? 0

const round = (n: number) => Math.round(n * 10) / 10

/** The mean of the two values in the middle when their number is even. */
function medianOf(values: number[]) {
    const sorted = [...values].sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)
    const high = sorted[middle] ?? 0
    return sorted.length % 2 === 1 ? high : ((sorted[middle - 1] ?? 0) + high) / 2
}

const runCommand = promisify(execFile)

/**
 * The memory of the server, and the CPU of all processes that are not of this gate, in percent of one core. The call of
 * `ps` does not block the clock of a case.
 */
async function sampleOf(server: number | undefined) {
    const { stdout } = await runCommand('ps', ['-Ao', 'pid=,ppid=,pcpu=,rss='])
    const all = stdout
        .trim()
        .split('\n')
        .map(line => {
            const [pid = 0, parent = 0, cpu = 0, rss = 0] = line.trim().split(/\s+/).map(Number)
            return { pid, parent, cpu, rss }
        })
    const own = new Set([process.pid])
    for (let before = 0; before !== own.size; ) {
        before = own.size
        for (const { pid, parent } of all) if (own.has(parent)) own.add(pid)
    }
    return {
        serverMb: (all.find(({ pid }) => pid === server)?.rss ?? 0) / 1024,
        others: all.reduce((sum, { pid, cpu }) => (own.has(pid) ? sum : sum + cpu), 0),
    }
}

/**
 * The rule for a valid case, fixed before the turn: the mean work of the other processes during the case, in percent of
 * one core, is not more than this. It is the same rule for a case that is below its limit.
 */
const MOST_OTHER_WORK = 200

/** A pass with less than this left is not proven: the clock has no load, check or compile of a definition. */
const LEAST_LEFT_MS = 300

function verdictOf(median: number, bar: number, others: number) {
    if (others > MOST_OTHER_WORK) return 'not valid'
    if (median >= bar) return 'does not pass'
    return bar - median < LEAST_LEFT_MS ? 'not proven' : 'passes'
}

function write(result: Record<string, unknown>) {
    appendFileSync(join(WORK, 'results.jsonl'), `${JSON.stringify(result)}\n`)
    process.stdout.write(`${JSON.stringify(result).slice(0, 400)}\n`)
}

/** The numbers of the answer of a part, by name. */
function partsOf(bodies: Buffer[]) {
    const names = new Map<string, number[]>()
    for (const body of bodies) {
        for (const [name, value] of Object.entries(JSON.parse(body.toString()))) {
            if (typeof value === 'number') names.set(name, [...(names.get(name) ?? []), value])
        }
    }
    return Object.fromEntries([...names].map(([name, values]) => [name, medianOf(values)]))
}

async function measureCase(
    server: Server,
    given: Case,
    runs: number,
    about: Record<string, unknown>
) {
    const token = server.token()
    const { ms: warmUp, body: first, encoding } = await call(server, token, given.path)
    const before = loadavg()[0]
    const samples = [await sampleOf(server.process.pid)]
    let isDone = false
    const watch = (async () => {
        while (!isDone) {
            await delay(500)
            samples.push(await sampleOf(server.process.pid))
        }
    })()
    const times: number[] = []
    const bodies: Buffer[] = []
    for (let i = 0; i < runs; i++) {
        const { ms, body } = await call(server, token, given.path)
        times.push(ms)
        if (given.isPart) bodies.push(body)
        if (!given.isPart && !body.equals(first))
            throw new Error(`${given.name}: two answers differ`)
    }
    isDone = true
    await watch
    const sorted = times.sort((a, b) => a - b)
    const median = medianOf(times)
    const others = samples.reduce((sum, sample) => sum + sample.others, 0) / samples.length
    const { bar, go } = given
    write({
        case: given.name,
        ...about,
        runs,
        // The call before the runs. For the first case of a server it is the first call after the start
        first: round(warmUp),
        median: round(median),
        p95: round(at(sorted, 0.95)),
        most: round(at(sorted, 1)),
        ...(bar === undefined ? {} : { bar, verdict: verdictOf(median, bar, others) }),
        ...(go === undefined ? {} : { go, factor: round(median / go) }),
        otherWork: Math.round(others),
        bytes: first.length,
        encoding,
        peakServerMb: Math.round(Math.max(...samples.map(({ serverMb }) => serverMb))),
        loadBefore: before,
        loadAfter: loadavg()[0],
        ...(given.isPart ? { parts: partsOf(bodies) } : {}),
    })
}

/** `read` for a text with marks, for `node:sqlite` with no rule and no server. */
function plainRead() {
    interface Plain {
        text: string
        values: SQLInputValue[]
    }
    const isPlain = (value: unknown): value is Plain =>
        typeof value === 'object' && value !== null && 'text' in value && 'values' in value
    const sql = (texts: TemplateStringsArray, ...given: unknown[]): Plain => {
        let text = texts[0] ?? ''
        const values: SQLInputValue[] = []
        for (const [i, value] of given.entries()) {
            if (isPlain(value)) {
                text += value.text
                values.push(...value.values)
            } else {
                text += '?'
                values.push(value as SQLInputValue)
            }
            text += texts[i + 1] ?? ''
        }
        return { text, values }
    }
    const join = (parts: Plain[], separator: string): Plain => ({
        text: parts.map(({ text }) => text).join(separator),
        values: parts.flatMap(({ values }) => values),
    })
    const table = (name: string): Plain => ({ text: name.replace('/', '_'), values: [] })
    const read = { sql, table, join } as unknown as Read
    return { read, statementOf: (fragment: unknown) => fragment as Plain }
}

/** Split (a): the statements in the SQLite of Node, with no rule, on the same database. */
function measureSqlite(runs: number) {
    const { read, statementOf } = plainRead()
    const timesOf = (set: DataSet, run: (db: DatabaseSync) => Record<string, number>) => {
        const db = new DatabaseSync(databaseOf(dataOf('grant', set)), { readOnly: true })
        run(db)
        const all = Array.from({ length: runs }, () => run(db))
        db.close()
        const names = Object.keys(all[0] ?? {})
        return Object.fromEntries(
            names.map(name => [name, round(medianOf(all.map(times => times[name] ?? 0)))])
        )
    }
    const time = (run: () => unknown) => {
        const start = performance.now()
        run()
        return performance.now() - start
    }
    const reportOf = (run: Run) => (db: DatabaseSync) => {
        const group = statementOf(groupStatement(read, run))
        let groups: Record<string, unknown>[] = []
        const groupMs = time(() => {
            groups = db.prepare(group.text).all(...group.values)
        })
        const order = groups.filter(row => row.z_level === 1).map(row => [row.k0, row.ck0])
        const detail = statementOf(detailStatement(read, run, JSON.stringify(order)))
        return { group: groupMs, detail: time(() => db.prepare(detail.text).all(...detail.values)) }
    }
    const runsOf: [string, DataSet, Run][] = [
        ['year', 'screen', { ...YEAR, limit: 201 }],
        ['month', 'screen', { ...MONTH, limit: 201 }],
        ['all-lines', 'screen', { limit: 201 }],
        ['export', 'export', { limit: 50_002 }],
    ]
    for (const [name, set, run] of runsOf) {
        write({
            case: name,
            engine: 'node:sqlite, no rule',
            runs,
            parts: timesOf(set, reportOf(run)),
        })
    }
    // Not the sheet: the SQLite of Node (3.54) refuses a statement that uses CTEs more than 1,000 times. The SQLite of the
    // server (3.50) does not count them, and `sheet-part` gives its times
}

const casesOf = (set: DataSet) =>
    CASES.filter(own => own.set === set && (only.length === 0 || only.includes(own.name)))

/** The plan of each statement, with the rules of the reader. */
async function writePlans(server: Server, variant: Variant, set: DataSet) {
    const paths: Record<DataSet, Record<string, string>> = {
        screen: { year: `plan${query(YEAR)}`, month: `plan${query(MONTH)}`, 'all-lines': 'plan' },
        export: { export: 'plan?limit=50002' },
        sheet: { sheet: 'plan?sheet=1' },
    }
    const token = server.token()
    for (const [name, path] of Object.entries(paths[set])) {
        const { body } = await call(server, token, path)
        write({ plan: name, variant, ...JSON.parse(body.toString()) })
    }
}

/** That of `libsqlite3-sys` 0.35.0 in the pinned Ferrobase. */
const SERVER_SQLITE = '3.50.2'

async function measure(runs: number) {
    rmSync(join(WORK, 'results.jsonl'), { force: true })
    write({
        sqliteOfServer: SERVER_SQLITE,
        sqliteOfNode: process.versions.sqlite,
        mostOtherWork: MOST_OTHER_WORK,
        leastLeftMs: LEAST_LEFT_MS,
    })
    const sets: DataSet[] = ['screen', 'export', 'sheet']
    for (const idle of [0, 1]) {
        for (const set of sets) {
            const flags = ['--shared-idle-runtimes', String(idle)]
            const server = await startServer('grant', dataOf('grant', set), flags)
            const isIn = ({ isPart, isAlsoIdle }: Case) => idle === 0 || !isPart || isAlsoIdle
            for (const given of casesOf(set).filter(isIn)) {
                await measureCase(server, given, given.isPart ? Math.min(runs, 5) : runs, {
                    variant: 'grant',
                    idle,
                })
            }
            if (idle === 0) await writePlans(server, 'grant', set)
            await server.stop()
        }
    }
    for (const [variant, set] of DATABASES) {
        if (variant === 'grant') continue
        const server = await startServer(variant, dataOf(variant, set))
        for (const given of casesOf(set).filter(own => own.forms?.includes(variant))) {
            await measureCase(server, given, Math.min(runs, 5), { variant, idle: 0 })
        }
        await writePlans(server, variant, set)
        await server.stop()
    }
    if (only.length === 0) measureSqlite(Math.min(runs, 5))
}

// The check ----------------------------------------------------------------------------------------------------------

const isEmpty = (value: unknown) => value === null || value === false || value === '' || value === 0

/** Each difference of two JSON values. Go also writes the empty fields of a row, and our answer leaves them out. */
function differences(ours: unknown, go: unknown, path = ''): string[] {
    if (typeof ours === 'object' && ours !== null && typeof go === 'object' && go !== null) {
        const keys = new Set([...Object.keys(ours), ...Object.keys(go)])
        return [...keys].flatMap(key =>
            differences(
                (ours as Record<string, unknown>)[key],
                (go as Record<string, unknown>)[key],
                `${path}/${key}`
            )
        )
    }
    if (ours === go || (ours === undefined && isEmpty(go))) return []
    return [`${path}: ${JSON.stringify(ours)}, and Go has ${JSON.stringify(go)}`]
}

function report(name: string, found: string[]) {
    process.stdout.write(
        `${name}: ${found.length === 0 ? 'equal' : `${found.length} differences`}\n`
    )
    for (const line of found.slice(0, 10)) process.stdout.write(`    ${line}\n`)
    if (found.length > 0) process.exitCode = 1
}

const goAnswer = (name: string) => {
    const file = join(GO, name)
    return existsSync(file) ? readFileSync(file) : null
}

async function check() {
    for (const [variant, set] of DATABASES) {
        const server = await startServer(variant, dataOf(variant, set))
        const token = server.token()
        const bodyOf = async (path: string) => (await call(server, token, path)).body
        if (set === 'screen') {
            for (const [name, run] of Object.entries({ year: YEAR, month: MONTH })) {
                const go = goAnswer(`${name}.json`)
                const ours = JSON.parse((await bodyOf(`screen${query(run)}`)).toString())
                if (go === null) report(`${variant} ${name}`, ['no answer of Go'])
                else
                    report(
                        `${variant} ${name}`,
                        differences(ours.rows, JSON.parse(go.toString()).rows)
                    )
            }
        } else if (set === 'export') {
            const go = goAnswer('export.csv')
            const ours = await bodyOf('export')
            const isSame = go?.equals(ours) ?? false
            report(
                `${variant} export, ${ours.length} bytes`,
                isSame ? [] : lineDifferences(ours, go)
            )
        } else {
            const go = JSON.parse(goAnswer('sheet.json')?.toString() ?? '[]')
            const ours = JSON.parse((await bodyOf('sheet')).toString())
            report(`${variant} sheet, ${ours.length} rows`, differences(ours, go))
        }
        await server.stop()
    }
}

function lineDifferences(ours: Buffer, go: Buffer | null) {
    const [a, b] = [ours, go ?? Buffer.from('')].map(file => file.toString().split('\r\n'))
    if (a === undefined || b === undefined) return ['no file']
    const count = Math.max(a.length, b.length)
    return Array.from({ length: count }, (_, i) => i)
        .filter(i => a[i] !== b[i])
        .map(i => `line ${i + 1}: ${a[i]}, and Go has ${b[i]}`)
}

/** The rate of the fill through a route, on a copy, and the largest batch that one call can write. */
async function fillRate() {
    const data = join(WORK, 'data/fill-rate')
    rmSync(data, { recursive: true, force: true })
    copyData(dataOf('grant', 'screen'), data)
    const server = await startServer('grant', data)
    const headers = {
        authorization: `Bearer ${server.token()}`,
        'content-type': 'application/json',
    }
    for (const count of [100, 1000, 2000, 5000, 10_000, 20_000]) {
        const body = JSON.stringify({ count, entry: 'bent00000000000', account: 'bacc00000000000' })
        const start = performance.now()
        const answer = await fetch(`${server.url}/api/zoo/gate/fill`, {
            method: 'POST',
            headers,
            body,
        })
        const text = (await answer.text()).slice(0, 300)
        const ms = round(performance.now() - start)
        process.stdout.write(`${count} rows: ${answer.status}, ${ms} ms, ${text}\n`)
    }
    const errors = server
        .log()
        .split('\n')
        .filter(line => /ERROR|WARN/.test(line))
    process.stdout.write(`${errors.join('\n').slice(0, 2000)}\n`)
    await server.stop()
    rmSync(data, { recursive: true })
}

if (command === 'prepare') await prepare(option === 'small')
else if (command === 'check') await check()
else if (command === 'measure') await measure(Number(option) || 5)
else if (command === 'fill-rate') await fillRate()
else throw new Error('give prepare, check, fill-rate or measure')
