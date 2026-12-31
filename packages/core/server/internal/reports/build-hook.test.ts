// The work of a new build, on the server of an installation: a test server runs no build hook on its seeded database.
// No request reaches the server here, so only the hook can start the work.
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { addPage, makeFixtureApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { untilPasses } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { shippedReports } from '../../../../../tests/fixtures/packages/salesstub/server/shipped'

const PUBLIC_URL = 'http://127.0.0.1'
const KEYS = shippedReports.map(({ key }) => key).sort()

let app: ScratchApp
let data: string
const stops: (() => Promise<void>)[] = []

beforeAll(() => {
    app = makeFixtureApp('salesstub')
    addPage(app)
    data = mkdtempSync(join(tmpdir(), 'tinycld-build-hook-'))
})

afterAll(async () => {
    for (const stop of stops) await stop()
    rmSync(data, { recursive: true, force: true })
    app?.remove()
})

async function serve() {
    const args = ['serve', '--app', app.dir, '--data', data, '--port', '0']
    const child = spawn(app.binary, [...args, '--public-url', PUBLIC_URL])
    const closed = once(child, 'close')
    const lines: string[] = []
    createInterface({ input: child.stderr }).on('line', line => lines.push(line))
    await new Promise<void>((resolve, reject) => {
        child.once('close', code => {
            reject(new Error(`serve ended with ${code}\n${lines.slice(-50).join('\n')}`))
        })
        createInterface({ input: child.stdout }).on('line', line => {
            if (JSON.parse(line).event === 'ready') resolve()
        })
    })
    const stop = async () => {
        if (child.exitCode === null) child.kill('SIGTERM')
        await closed
    }
    stops.push(stop)
    return stop
}

/** Another server code, so the next start is a new build. */
function change(name: string) {
    const code = `\nimport { routes as ${name} } from 'ferrobase:server'\n${name}.get('/${name}', () => new Response('${name}'), { public: true })\n`
    appendFileSync(join(app.dir, 'packages/salesstub/server/index.ts'), code)
}

function createUser(role: string) {
    const id = newId()
    const email = `${id.toLowerCase()}@example.test`
    // With no `--app`, the command does not know the roles of the app
    const at = ['--app', app.dir, '--data', data]
    const args = ['auth', 'create-user', ...at, '--id', id, '--email', email]
    const { status, stdout, stderr } = spawnSync(
        app.binary,
        [...args, '--role', role, '--password-stdin'],
        {
            encoding: 'utf8',
            input: 'correct horse battery staple',
            env: { ...process.env, FERROBASE_HTTP_PUBLIC_URL: PUBLIC_URL },
        }
    )
    if (status !== 0) throw new Error(`create-user\n${stdout}\n${stderr}`)
    return id
}

function withData<T>(run: (database: DatabaseSync) => T): T {
    const database = new DatabaseSync(join(data, 'db/data.sqlite'))
    try {
        database.exec('PRAGMA busy_timeout = 5000')
        return run(database)
    } finally {
        database.close()
    }
}

interface Stored {
    id: string
    owner: string
    shipped_key: string
    broken: string | null
}

const reports = () =>
    withData(database =>
        database.prepare('SELECT id, owner, shipped_key, broken FROM core_reports').all()
    ) as unknown as Stored[]

const shippedKeys = () =>
    reports()
        .map(report => report.shipped_key)
        .filter(Boolean)
        .sort()

const brokenOf = (id: string) => reports().find(report => report.id === id)?.broken

function saveGone(owner: string) {
    const id = newId()
    const spec = {
        version: 4,
        source: 'salesstub.gone',
        columns: [{ id: 'amount', path: [{ field: 'amount' }] }],
    }
    withData(database =>
        database
            .prepare("INSERT INTO core_reports (id, owner, title, spec) VALUES (?, ?, 'Gone', ?)")
            .run(id, owner, JSON.stringify(spec))
    )
    return id
}

test('a new build ships the reports and marks the broken ones with no request', async () => {
    // With no owner and no admin there is nobody to own a report
    await (await serve())()
    expect(reports()).toEqual([])

    const admin = createUser('admin')
    const owner = createUser('owner')
    const first = saveGone(admin)
    change('second')
    const stopSecond = await serve()
    // The check of the saved reports comes after the shipped ones
    await untilPasses(() => expect(brokenOf(first)).toEqual(expect.any(String)))
    expect(shippedKeys()).toEqual(KEYS)
    expect(reports().filter(report => report.shipped_key && report.owner !== owner)).toEqual([])
    await stopSecond()

    // A source that went with a later build: its report gets the mark, and nothing ships a second time
    const second = saveGone(admin)
    change('third')
    await serve()
    await untilPasses(() => expect(brokenOf(second)).toEqual(expect.any(String)))
    expect(shippedKeys()).toEqual(KEYS)
})
