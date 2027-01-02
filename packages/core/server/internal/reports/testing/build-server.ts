// A real server for the tests of what the build job of the reports does: the fixture package `salesstub`, and a probe
// in core that can do what only server code does.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startServer } from '@ferrobase/client/testing'
import { type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeFixtureApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import { startWithJobs } from '@tinycld/core/server/internal/test-server'

const PROBE = `
import { hooks, jobs, kv, reject, rpc } from 'ferrobase:server'
import { buildHash } from '@tinycld/core/server/internal/reports/build-hash'
import { ensureReportsCurrent } from '@tinycld/core/server/internal/reports/current'

// Ends the run that writes the mark of the report with this title, for as long as the key is there
hooks.before('core/reports', 'update', async ({ record }) => {
    if (record.broken && (await kv.get('probe.cut')) === record.title) throw reject('cut', 'cut here')
})

// Server code writes the field for the guests as the key says, also 'none', for a row that an older build left. It runs
// after the hooks of core, which compute the field
const forceMark = async ({ record }) => {
    const mark = await kv.get('probe.mark')
    if (mark !== null) record.guest_package = mark === 'none' ? null : mark
}
hooks.before('core/reports', 'create', forceMark)
hooks.before('core/reports', 'update', forceMark)

const REPORTS = 'core/reports'
const small = ({ spec, ...rest }) => rest

rpc.define('core.probeBuild', async ({ op, id, set, value, where, record, title, count, parts, owner }, ctx) => {
    const db = ctx.admin.db
    if (op === 'ensure') return ensureReportsCurrent()
    // Jobs of the work with no key, so that they start at one time and also while another one is at work
    if (op === 'jobs') {
        const payload = { hash: await buildHash() }
        await db.transaction(async () => {
            for (let index = 0; index < count; index++) await jobs.enqueue('core-reports-build', payload)
        })
        return
    }
    if (op === 'reset') {
        await kv.delete('reports.build')
        for (const { key } of await kv.list({ prefix: 'reports.building.' })) await kv.delete(key)
        return ensureReportsCurrent()
    }
    if (op === 'hash') return kv.get('reports.build')
    if (op === 'kv') return value === null ? kv.delete(id) : kv.set(id, value)
    if (op === 'parts') return kv.get('probe.parts')
    if (op === 'works') return (await kv.list({ prefix: 'probe.work.' })).length
    if (op === 'find') return db.find(REPORTS, { where, orderBy: [{ field: 'id', direction: 'asc' }], limit: 100 })
    // The rows stay in the call, and only their count goes to the test
    if (op === 'hold') return (await db.find(REPORTS, { where, limit: count })).length
    if (op === 'shares')return db.find('core/report_shares', { where: { report: { _eq: id } } })
    if (op === 'share') return db.create('core/report_shares', record)
    if (op === 'create') return db.create(REPORTS, record)
    if (op === 'update') return db.update(REPORTS, id, set).then(small)
    if (op === 'delete') return db.delete(REPORTS, id)
    if (op === 'many') {
        // Many small objects, which take much more memory than their text
        const pad = Array.from({ length: parts }, () => ({}))
        const spec = { version: 4, source: 'salesstub.gone', pad }
        await db.transaction(async tx => {
            for (let index = 0; index < count; index++) await tx.create(REPORTS, { owner, title, spec })
        })
        return
    }
    // All reports with no definition: many large ones do not fit in one call
    const all = []
    let after = ''
    for (;;) {
        const [found] = await db.find(REPORTS, { where: { id: { _gt: after } }, orderBy: [{ field: 'id', direction: 'asc' }], limit: 1 })
        if (!found) return all
        after = found.id
        all.push(small(found))
    }
})
`

export interface BuildServerOptions {
    /** The name of the fixture package. */
    fixture: string
    env: 'test' | 'firstrun'
    /** More server code of the fixture package. */
    packageCode?: string
}

/** Puts `to` in place of `from` in a file of the copy, so that a test can make a part of the work short. */
function edit(file: string, from: string, to: string) {
    const code = readFileSync(file, 'utf8')
    if (!code.includes(from)) throw new Error(`${file} has no '${from}'`)
    writeFileSync(file, code.replace(from, to))
}

const append = (file: string, text: string) =>
    writeFileSync(file, `${readFileSync(file, 'utf8')}${text}`)

export async function startBuildServer({ fixture, env, packageCode }: BuildServerOptions) {
    const app = makeFixtureApp(fixture)
    addPage(app)
    const core = join(app.dir, 'packages/core/server')
    append(join(core, 'index.ts'), "import './probe'\n")
    writeFileSync(join(core, 'probe.ts'), PROBE)
    // The test makes the time of a part short, so that a few reports need more than one part
    for (const name of ['current.ts', 'validate.ts']) {
        const file = join(core, 'internal/reports', name)
        edit(file, 'Date.now() + PART_MS', "Date.now() + ((await kv.get('probe.part')) ?? PART_MS)")
        if (name === 'validate.ts') append(file, "import { kv } from 'ferrobase:server'\n")
    }
    // And counts the parts that a job passed on
    edit(
        join(core, 'internal/reports/current.ts'),
        'async () => void (await jobs.enqueue(BUILD_JOB, next))',
        "async () => { await jobs.enqueue(BUILD_JOB, next); await kv.set('probe.parts', 1 + ((await kv.get<number>('probe.parts')) ?? 0)) }"
    )
    // And notes each run that does the work. A run has one or more parts
    edit(
        join(core, 'internal/reports/current.ts'),
        'await kv.delete(BUILT)',
        "await kv.delete(BUILT); await kv.set('probe.work.' + run, true)"
    )
    if (packageCode) append(join(app.dir, 'packages', fixture, 'server/index.ts'), packageCode)
    const logs = join(app.dir, '../logs')
    mkdirSync(logs)
    const server = await startWithJobs(() =>
        startWithLog(logs, binary => startServer({ app: app.dir, binary, env }))
    )
    const clients = testClients(server)
    return {
        server,
        clients,
        logs,
        // A call that fails says only that the server could not answer, so its error gets the log of the server
        probe: (client: SignedInClient, op: string, args: object = {}) =>
            withLog(
                server,
                () => client.connection.call('core.probeBuild', { op, ...args }) as Promise<never>
            ),
        async stop() {
            clients.close()
            await server.stop()
            app.remove()
        },
    }
}

export type BuildServer = Awaited<ReturnType<typeof startBuildServer>>
