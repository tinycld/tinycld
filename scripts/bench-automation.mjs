// Measures the speed of automation, for docs/v1/automation-speed.md.
//   node scripts/bench-automation.mjs [--rounds <n>] [--only <case,…>] [--kept <n,…>]
// The cases are `start`, `write`, `dispatch`, `limit`, `save` and `delivery`. In each round, each case has a new server of
// a copy of the app. `--kept` has the forms to compare: how many idle runtimes a shared thread keeps for the next call.
// `--logs <directory>` keeps the log of the server of each case.
// Another setting of Ferrobase in the environment (`FERROBASE_…`) reaches the server too.
// It is no test: a number depends on the machine and its load, so nothing here passes or fails by a time.
//
// The time of a hook and of a job is from the log of Ferrobase, which writes `duration_us` at the end of each. That is
// wall time, so it is never below the CPU time. No tool of Ferrobase gives the CPU time of a hook.
import './node-version.mjs'
import { spawnSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import {
    appendFileSync,
    chmodSync,
    cpSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { availableParallelism, loadavg, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { startServer } from '@ferrobase/client/testing'
// By path: the entry of the client also loads the collections, whose library Node does not find from there
import { connect } from '../../ferrobase/client/src/connection.ts'
import { newId } from '../../ferrobase/client/src/id.ts'
import { addPage, makeScratchApp } from '../packages/core/server/internal/scratch-app.ts'
import { pinProblem } from './get-ferrobase.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SECRET = 's3cret'
const BODY = JSON.stringify({ data: 'a'.repeat(10 * 1024 - JSON.stringify({ data: '' }).length) })
const LONGEST_WAIT_MS = 60_000

const TICKET = `{
        title: text(), status: text(), user: relation('users'), created: date(), updated: date(),
    }`
const RULES = '{ read: row => eq(row.user, user.id), create: row => eq(row.user, user.id) }'
// `controls` has the same fields and rules, and no trigger, so no hook
const SCHEMA = `
import { collection, date, defineSchema, eq, relation, text, user } from '@ferrobase/client/schema'
export default defineSchema({
    tickets: collection({ fields: ${TICKET}, rules: ${RULES} }),
    controls: collection({ fields: ${TICKET}, rules: ${RULES} }),
})
`
const SERVER = `
import { db, hooks, rpc } from 'ferrobase:server'
globalThis.provideWidgets({ db, hooks, rpc })
`
// A file of core in the copy registers for the package. This is from before a package could import core: see G25 in
// "FERROBASE-GAPS.md"
const PROBE = `
import { jobs, routes } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
import { provideWebhookSource } from '@tinycld/core/server/webhooks/registry'

const text = { type: 'text' }
const date = { type: 'date' }
const ticket = { title: text, status: text, user: { type: 'relation', target: 'users' }, created: date, updated: date }
globalThis.provideWidgets = server =>
    provideAutomation(
        'widgets',
        { triggers: [{ id: 'ticket-created', label: 'created', collection: 'widgets/tickets', on: 'create', fields: ['title', 'status', 'user'] }] },
        { server, schema: { 'widgets/tickets': { fields: ticket }, users: { fields: { name: text } } } }
    )

let calls = 0
routes.get('/bench/count', () => new Response(String(++calls)), { public: true })
routes.get('/bench/empty', () => new Response('ok'), { public: true })
jobs.define('bench-empty', () => {})
routes.get(
    '/bench/enqueue',
    async (_request, ctx) => {
        await ctx.admin.db.transaction(() => jobs.enqueue('bench-empty', {}))
        return new Response('ok')
    },
    { public: true }
)

provideWebhookSource('acme', {
    secret: async () => '${SECRET}',
    external: { signatureHeader: 'X-TinyCld-Signature-256', deliveryId: headers => headers.get('X-Acme-Delivery') },
    handle: async () => {},
})
`

let clockStart = performance.timeOrigin
/** On the clock of the log, with parts of a ms. */
const now = () => clockStart + performance.now()

/** The clock of the machine and `performance.now` go apart by more than 1 ms in 5 minutes. Each case sets `now` again. */
function setClock() {
    const end = performance.now() + 10
    let start = Number.NEGATIVE_INFINITY
    // `Date.now` has no parts of a ms, so the largest difference is the one at the start of a ms
    while (performance.now() < end) start = Math.max(start, Date.now() - performance.now())
    clockStart = start
}

const sorted = numbers => numbers.toSorted((a, b) => a - b)
const median = numbers => {
    const list = sorted(numbers)
    const middle = list.length / 2
    return Number.isInteger(middle)
        ? (list[middle - 1] + list[middle]) / 2
        : list[Math.floor(middle)]
}
const load = () => loadavg()[0].toFixed(0)

function check(isTrue, message) {
    if (!isTrue) throw new Error(message)
}

async function until(isDone, what) {
    const end = now() + LONGEST_WAIT_MS
    while (!isDone()) {
        check(now() < end, `${what}: not there after ${LONGEST_WAIT_MS} ms`)
        await delay(1)
    }
}

/** Replaces a text in a file of the copy, and stops when the text is not there any more. */
function replaceIn(file, from, to) {
    const text = readFileSync(file, 'utf8')
    check(text.includes(from), `${file} has no '${from}'`)
    writeFileSync(file, text.replace(from, to))
}

/** The copy of the app, and its build, which all the rounds use. */
function prepare(scratch) {
    const app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    try {
        addPage(app)
        const server = join(app.dir, 'packages/core/server')
        appendFileSync(join(server, 'index.ts'), "import './probe'\n")
        writeFileSync(join(server, 'probe.ts'), PROBE)
        // As in the Go case: the count of the deliveries runs, and refuses none
        replaceIn(join(server, 'internal/webhooks/receive.ts'), 'limit: 300,', 'limit: 1_000_000,')
        app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
        const prebuilt = join(scratch, 'build')
        app.run(['build', '--out', prebuilt])
        return { app, prebuilt }
    } catch (error) {
        app.remove()
        throw error
    }
}

/** The hooks and jobs that ended, from the log. `end` is on the clock of `now`. */
function spansOf(text) {
    const spans = []
    for (const line of text.split('\n')) {
        // The server refused a write for the limit of a hook. The client then sends the write again
        const refused = line.match(
            /database: .*event="hook_timeout" request_id="(\w+)" collection="(\S+?)"/
        )
        if (refused !== null) spans.push({ kind: 'refused', name: refused[2], request: refused[1] })
        const found = line.match(/^(\S+) .*ferrobase\.(before|before_commit|job)\{(.*?)\}: .*close/)
        if (found === null) continue
        const [, time, kind, fields] = found
        const field = name => fields.match(new RegExp(`(?:^| )${name}="?([^" ]*)`))?.[1]
        spans.push({
            kind,
            name: field('job') ?? field('collection'),
            id: field('job.id'),
            request: field('request_id'),
            outcome: field('outcome'),
            end: preciseTime(time),
            ms: Number(field('duration_us')) / 1000,
        })
    }
    return spans
}

/** The time in ms in the id of a job: its first 10 characters, each of 5 bits. */
const timeOfId = id =>
    [...id.slice(0, 10)].reduce(
        (sum, letter) => sum * 32 + '0123456789ABCDEFGHJKMNPQRSTVWXYZ'.indexOf(letter),
        0
    )

/**
 * The runs of a job for each event. `starts` has the start of each event. A run belongs to the event that enqueued it. The
 * time of its line in the log does not say that: on a busy machine the line can come after the start of the next event.
 */
const jobsByEvent = (spans, job, starts) => {
    const events = starts.map(() => [])
    for (const span of spans) {
        if (span.kind !== 'job' || span.name !== job) continue
        const event = starts.findLastIndex(start => Math.floor(start) <= timeOfId(span.id))
        events[event]?.push(span)
    }
    return events
}

/** `Date.parse` drops the microseconds. */
function preciseTime(text) {
    const [, seconds, part] = text.match(/^(.*?)\.(\d+)Z$/)
    return Date.parse(`${seconds}Z`) + Number(`0.${part}`) * 1000
}

/** One server with an empty state. The harness keeps the log for itself, so a small script puts it in a file. */
async function startRound({ app, prebuilt }, scratch, name) {
    const directory = mkdtempSync(join(scratch, 'round-'))
    const [binary, logFile, pidFile] = ['server', 'log', 'pid'].map(name => join(directory, name))
    writeFileSync(
        binary,
        [
            '#!/bin/sh',
            `echo $$ > '${pidFile}'`,
            // The two at `error` say at each start that a test server sends no mail and no push
            'export RUST_LOG=warn,ferrobase_js=info,ferrobase_js::lease=debug,ferrobase_auth::mail=error,ferrobase_push::capture=error',
            `exec '${app.binary}' "$@" 2>> '${logFile}'`,
        ].join('\n')
    )
    chmodSync(binary, 0o755)
    const logText = () => readFileSync(logFile, 'utf8')
    const server = await startServer({ app: app.dir, binary, prebuilt, env: 'test' }).catch(
        error => {
            throw new Error(`${error.message}\n${logText()}`)
        }
    )
    const connections = []
    setClock()
    return {
        server,
        spans: () => spansOf(logText()),
        /** The same, when the log has this number of ended runs of the job. */
        async spansWith(job, count) {
            const countNow = () =>
                spansOf(logText()).filter(span => span.kind === 'job' && span.name === job).length
            await until(() => countNow() >= count, `${count} runs of ${job}`)
            return spansOf(logText())
        },
        /** The CPU time of the process in ms, in steps of 10 ms. */
        cpu() {
            const pid = readFileSync(pidFile, 'utf8').trim()
            const { stdout } = spawnSync('ps', ['-o', 'time=', '-p', pid], { encoding: 'utf8' })
            const parts = stdout.trim().split(':').map(Number)
            return parts.reduce((sum, part) => sum * 60 + part, 0) * 1000
        },
        async signIn() {
            const { id, token } = await server.signIn({ role: 'member' })
            const url = `${server.url.replace(/^http/, 'ws')}/ws`
            const connection = connect({ url, auth: () => token })
            connections.push(connection)
            await until(() => connection.status() === 'open', 'the connection')
            return { id, connection }
        },
        async settle() {
            await server.hooks.settled()
            await server.jobs.idle()
        },
        async stop() {
            for (const connection of connections) connection.close()
            await server.stop()
            // A limit of time that a busy machine passes makes a job run again, which would be in the times
            const lines = logText().split('\n')
            const problems = lines.filter(line => / (WARN|ERROR) /.test(line))
            for (const problem of new Set(problems)) console.error(problem.slice(0, 400))
            if (values.logs) cpSync(logFile, join(values.logs, `${name}.log`))
        },
    }
}

const write = ({ connection }, ops) =>
    connection.write(ops, { jsonFields: new Set(['conditions', 'actions']) })

async function addTicket(person, collection = 'widgets/tickets') {
    const time = Date.now()
    const row = {
        id: newId(),
        title: 'urgent: disk full',
        status: 'open',
        user: person.id,
        created: time,
        updated: time,
    }
    await write(person, [{ op: 'insert', collection, row }])
    return row.id
}

/** The rule of the Go case. Only the rule at 4 of each ten matches, and each one reads its three conditions. */
function ruleOf(person, position) {
    const third = position % 10 === 4 ? 'disk' : `no-such-${position}`
    const conditions = [
        { field: 'title', op: 'contains', value: 'urgent' },
        { field: 'status', op: 'equals', value: 'open' },
        { field: 'title', op: 'contains', value: third },
    ]
    return {
        id: newId(),
        name: `r${position}`,
        scope: 'personal',
        owner: person.id,
        trigger_ref: 'widgets:ticket-created',
        conditions: { match: 'all', groups: [{ match: 'all', conditions }] },
        actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'Got {{title}}' } }],
        position,
    }
}

const insertOf = row => ({ op: 'insert', collection: 'core/rules', row })

/** One write for each rule: all of them in one transaction could pass the limit of its hooks. */
async function addRules(person, count) {
    for (let position = 0; position < count; position++) {
        await write(person, [insertOf(ruleOf(person, position))])
    }
}

/** Keeps when the client first sees each row that `isDone`, by the record that the row is about. */
async function watch({ connection }, collection, isDone) {
    const seen = new Map()
    let isReady = false
    let failure
    const take = row => {
        if (!isDone(row)) return
        const ofRecord = seen.get(row.record_id) ?? new Map()
        if (!ofRecord.has(row.id)) ofRecord.set(row.id, { at: now(), row })
        seen.set(row.record_id, ofRecord)
    }
    connection.subscribe(
        collection,
        { where: null },
        {
            onSnapshot() {
                isReady = true
            },
            onDelta: rows => rows.forEach(take),
            onInsert: take,
            onUpdate: take,
            onDelete() {},
            onError(error) {
                failure = error
            },
        }
    )
    await until(() => isReady || failure, collection)
    return {
        async all(record, count) {
            await until(
                () => failure || (seen.get(record)?.size ?? 0) >= count,
                `${count} rows of ${collection}`
            )
            if (failure) throw failure
            const found = [...seen.get(record).values()]
            check(found.length === count, `${found.length} rows of ${collection}, not ${count}`)
            return { at: Math.max(...found.map(({ at }) => at)), rows: found.map(({ row }) => row) }
        },
    }
}

/** What each route and each job costs before it does anything: the cause of most of the times below. */
async function measureStart({ server, settle, spansWith, cpu }) {
    const [warmUp, calls] = [10, 60]
    const call = async path => {
        const response = await server.fetch(`/api/core/bench/${path}`)
        check((await response.text()) === 'ok', `${path}: ${response.status}`)
    }
    for (let index = 0; index < warmUp + calls; index++) {
        await call('enqueue')
        await settle()
    }
    const all = await spansWith('bench-empty', warmUp + calls)
    const jobs = all.filter(({ name }) => name === 'bench-empty').slice(warmUp)
    const times = []
    const cpuBefore = cpu()
    for (let index = 0; index < calls; index++) {
        const start = now()
        await call('empty')
        times.push(now() - start)
    }
    return {
        'an empty route (client)': median(times),
        'an empty route: CPU of the server': (cpu() - cpuBefore) / calls,
        'an empty job (log)': median(jobs.map(({ ms }) => ms)),
    }
}

/**
 * The client sends at most 40 frames a second after a burst (`RATE_MARGIN`), and the wait of a frame would be in the time
 * of its write.
 */
const pause = () => delay(40)

/** A write with no rule. The two collections take turns, so that both have the same load. */
async function measureWrite({ signIn, settle, spans }) {
    const person = await signIn()
    const times = { 'widgets/controls': [], 'widgets/tickets': [] }
    const [warmUp, writes] = [20, 200]
    for (let index = -warmUp; index < writes; index++) {
        for (const collection of Object.keys(times)) {
            await pause()
            const start = now()
            await addTicket(person, collection)
            if (index >= 0) times[collection].push(now() - start)
        }
    }
    await settle()
    const hooks = spans().filter(span => span.name === 'widgets/tickets')
    check(hooks.length === warmUp + writes, `the hook ran ${hooks.length} times`)
    check(!spans().some(({ name }) => name === 'automation-dispatch'), 'a job of a rule ran')
    const [control, withHook] = Object.values(times).map(median)
    return {
        'write, no hook (client)': control,
        'write, no rule (client)': withHook,
        'write, no rule: the difference': withHook - control,
        'write, no rule: the hook (log)': median(hooks.slice(warmUp).map(({ ms }) => ms)),
    }
}

/** The events of a person with `rules` rules, one after the other. */
async function measureEvents(round, name, { rules, events }) {
    const { signIn, settle, spansWith, cpu } = round
    const person = await signIn()
    await addRules(person, rules)
    const runs = await watch(person, 'core/rule_runs', row => row.finished_at !== null)
    const notes = await watch(person, 'core/notifications', () => true)
    const matches = rules / 10
    const measured = []
    const warmUp = Math.ceil(events / 4)
    let cpuBefore = 0
    for (let index = 0; index < warmUp + events; index++) {
        if (index === warmUp) cpuBefore = cpu()
        const start = now()
        const ticket = await addTicket(person)
        const written = now()
        const ofRuns = await runs.all(ticket, rules)
        const ofNotes = await notes.all(ticket, matches)
        for (const { error, matched, results } of ofRuns.rows) {
            check(error === null, `a run failed: ${error}`)
            check(!matched || results[0]?.status === 'ok', 'the action of a run failed')
        }
        const matched = ofRuns.rows.filter(row => row.matched).length
        check(matched === matches, `${matched} matches, not ${matches}`)
        // The push is a job that comes after the notification
        await settle()
        if (index >= warmUp) measured.push({ start, written, ofRuns, ofNotes })
    }
    const cpuOfOne = (cpu() - cpuBefore) / events
    const of = pick => median(measured.map(pick))
    const all = await spansWith('core.notify.deliver', matches * (warmUp + events))
    const starts = measured.map(({ start }) => start)
    const result = {
        [`${name}: to the answer of the write`]: of(({ start, written }) => written - start),
        [`${name}: to the end of the last run`]: of(({ start, ofRuns }) => ofRuns.at - start),
        [`${name}: to the last notification`]: of(({ start, ofNotes }) => ofNotes.at - start),
        [`${name}: CPU of the server for one event`]: cpuOfOne,
    }
    for (const job of ['automation-dispatch', 'automation-step', 'core.notify.deliver']) {
        const ofJob = jobsByEvent(all, job, starts)
        check(
            ofJob.every(list => list.length > 0),
            `an event has no ${job}`
        )
        const begins = ofJob.map(
            (list, index) => Math.min(...list.map(({ end, ms }) => end - ms)) - starts[index]
        )
        const ends = ofJob.map(
            (list, index) => Math.max(...list.map(({ end }) => end)) - starts[index]
        )
        // Ferrobase runs it again after 10 s, so the times of this round are not those of the work
        const failed = ofJob.flat().filter(({ outcome }) => outcome !== 'ok').length
        if (failed > 0) console.error(`${name}: ${failed} runs of ${job} failed`)
        result[`${name}: ${job}, first start`] = median(begins)
        result[`${name}: ${job}, last end`] = median(ends)
        result[`${name}: ${job}, time of one`] = median(ofJob.flat().map(({ ms }) => ms))
        result[`${name}: ${job}, longest one`] = Math.max(...ofJob.flat().map(({ ms }) => ms))
    }
    return result
}

/** A person who has 99 rules that are on saves one more. */
async function measureSave({ signIn, settle, spans, cpu }) {
    const person = await signIn()
    await addRules(person, 99)
    await settle()
    const saves = 50
    const times = []
    const cpuBefore = cpu()
    for (let index = 0; index < saves; index++) {
        await pause()
        await pause()
        const row = ruleOf(person, 99)
        const start = now()
        await write(person, [insertOf(row)])
        times.push(now() - start)
        await write(person, [{ op: 'delete', collection: 'core/rules', id: row.id }])
    }
    const cpuAfter = cpu()
    await settle()
    // The limit is for all the `before` hooks of a record together, and for all the `beforeCommit` hooks of a collection
    const requests = new Map()
    const all = spans()
    const refused = new Set(all.filter(span => span.kind === 'refused').map(span => span.request))
    for (const { kind, name, request, ms } of all) {
        if (name !== 'core/rules' || refused.has(request)) continue
        const sums = requests.get(request) ?? { before: 0, before_commit: 0 }
        sums[kind] += ms
        requests.set(request, sums)
    }
    const count = 99 + saves * 2
    check(requests.size === count, `${requests.size} writes in the log, not ${count}`)
    // After the first 99 saves, a save and its delete take turns
    const ofSaves = [...requests.values()].slice(99).filter((_, index) => index % 2 === 0)
    const result = {
        'save of rule 100 (client)': median(times),
        'save of rule 100: CPU of the server, with the delete': (cpuAfter - cpuBefore) / saves,
    }
    for (const kind of ['before', 'before_commit']) {
        const list = ofSaves.map(sums => sums[kind])
        result[`save of rule 100: ${kind} hooks, median`] = median(list)
        result[`save of rule 100: ${kind} hooks, longest`] = Math.max(...list)
    }
    return result
}

async function measureDelivery({ server, settle, spansWith, cpu }) {
    const [warmUp, deliveries] = [20, 150]
    const signature = `sha256=${createHmac('sha256', SECRET).update(BODY).digest('hex')}`
    const measured = []
    let cpuBefore = 0
    for (let index = -warmUp; index < deliveries; index++) {
        if (index === 0) cpuBefore = cpu()
        const start = now()
        const response = await server.fetch('/api/core/webhooks/acme', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-TinyCld-Signature-256': signature,
                'X-Acme-Delivery': `dlv-${index}`,
            },
            body: BODY,
        })
        const answer = await response.text()
        const answered = now()
        check(response.status === 200 && answer === '{"ok":true}', `${response.status}: ${answer}`)
        await settle()
        if (index >= 0) measured.push({ start, answered })
    }
    const cpuOfOne = (cpu() - cpuBefore) / deliveries
    const job = 'webhook-delivery'
    const all = await spansWith(job, warmUp + deliveries)
    const starts = measured.map(({ start }) => start)
    const jobs = jobsByEvent(all, job, starts).map(list => {
        check(list.length === 1 && list[0].outcome === 'ok', `a delivery has ${list.length} jobs`)
        return list[0]
    })
    const ends = jobs.map(({ end }, index) => end - starts[index])
    return {
        'delivery: to the answer': median(measured.map(({ start, answered }) => answered - start)),
        'delivery: to the end of its job': median(ends),
        'delivery: time of the job': median(jobs.map(({ ms }) => ms)),
        'delivery: CPU of the server for one, with its job': cpuOfOne,
    }
}

const CASES = {
    start: measureStart,
    write: measureWrite,
    dispatch: round => measureEvents(round, '10 rules', { rules: 10, events: 40 }),
    limit: round => measureEvents(round, '100 rules', { rules: 100, events: 8 }),
    save: measureSave,
    delivery: measureDelivery,
}

const { values } = parseArgs({
    // pnpm can hand a `--` to the script
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
        rounds: { type: 'string', default: '5' },
        only: { type: 'string' },
        kept: { type: 'string', default: '0,3' },
        logs: { type: 'string' },
    },
})
const rounds = Number(values.rounds)
const forms = values.kept.split(',').map(Number)
const chosen = values.only?.split(',') ?? Object.keys(CASES)
const unknown = chosen.filter(name => !(name in CASES))
const problem =
    pinProblem(APP_DIR) ??
    (unknown.length > 0 ? `no such case: ${unknown.join()}` : undefined) ??
    (Number.isInteger(rounds) && rounds > 0 ? undefined : '--rounds needs a number above 0') ??
    (forms.every(Number.isInteger) ? undefined : '--kept needs numbers with a comma between them')
if (problem) {
    console.error(problem)
    process.exit(1)
}

const scratch = mkdtempSync(join(tmpdir(), 'tinycld-bench-'))
const { commit } = JSON.parse(readFileSync(join(APP_DIR, 'ferrobase-version.json'), 'utf8'))
console.log(`${new Date().toISOString()}, Ferrobase ${commit.slice(0, 8)}, load ${load()}`)

/** The settings of the server for a number of kept runtimes. */
function chooseForm(kept) {
    // The default of Ferrobase
    const sharedThreads = Math.max(1, Math.floor(availableParallelism() / 4))
    process.env.FERROBASE_SERVER_CODE_SHARED_IDLE_RUNTIMES = String(kept)
    if (kept === 0) delete process.env.FERROBASE_SERVER_CODE_AFTER_HOOK_CONCURRENCY
    else process.env.FERROBASE_SERVER_CODE_AFTER_HOOK_CONCURRENCY = String(2 * sharedThreads)
}

/** Proves that the setting has its effect: a counter in a module goes up only in a runtime that is used again. */
async function checkForm({ server }, kept) {
    const counts = []
    for (let call = 0; call < 12; call++) {
        counts.push(await (await server.fetch('/api/core/bench/count')).text())
    }
    const isUsedAgain = counts.some(count => count !== '1')
    check(isUsedAgain === kept > 0, `${kept} kept runtimes, but the counter gave ${counts}`)
    return counts.join(' ')
}

let prepared
const results = new Map()
const proofs = new Map()
try {
    prepared = prepare(scratch)
    for (let index = 1; index <= rounds; index++) {
        // The forms take turns, so that they have the same load
        for (const [column, kept] of forms.entries()) {
            const before = load()
            chooseForm(kept)
            // A server for each case, so that no case has the rows and the rules of another one
            for (const name of chosen) {
                const round = await startRound(prepared, scratch, `${index}-${kept}-${name}`)
                try {
                    proofs.set(kept, await checkForm(round, kept))
                    const measured = await CASES[name](round)
                    // A stop then loses only the case that runs
                    console.log(`round ${index}, ${kept} kept, load ${load()}`, measured)
                    for (const [key, value] of Object.entries(measured)) {
                        const columns = results.get(key) ?? forms.map(() => [])
                        columns[column].push(value)
                        results.set(key, columns)
                    }
                } finally {
                    await round.stop()
                }
            }
            console.log(`round ${index}, ${kept} kept: load ${before} to ${load()}`)
        }
    }
} finally {
    prepared?.app.remove()
    rmSync(scratch, { recursive: true, force: true })
}

for (const [kept, counts] of proofs) console.log(`${kept} kept: 12 calls counted ${counts}`)
const heads = forms.map(kept => `${kept} kept runtimes`).join(' | ')
console.log(`\nIn ms: the median of ${rounds} rounds (lowest to highest)\n`)
console.log(`| Value | ${heads} |\n|---|${forms.map(() => '---|').join('')}`)
for (const [key, columns] of results) {
    const cells = columns.map(list => {
        const [middle, low, high] = [median(list), Math.min(...list), Math.max(...list)]
        return `${middle.toFixed(2)} (${low.toFixed(2)} to ${high.toFixed(2)})`
    })
    console.log(`| ${key} | ${cells.join(' | ')} |`)
}
