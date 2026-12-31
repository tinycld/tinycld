// Stored values that a start did not use. Only a restart of one data directory makes them, and a test server
// keeps no data, so this test runs `ferrobase serve`.
import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createOperator, type Operator } from '@ferrobase/client/operator'
import { BACKUP_FIELDS } from '@tinycld/core/client/internal/components/settings/server-settings/backup-fields'
import {
    createServerSave,
    operatorAccess,
    removeUnused,
} from '@tinycld/core/client/internal/lib/operator/server-save'
import { serverBuild } from '@tinycld/core/server/internal/server-build'
import { app, coreBinary } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest'

const EMAIL = 'owner@example.org'
const PASSWORD = 'correct horse battery staple'
const BACKUP_KEY = Buffer.alloc(32, 7).toString('base64url')

let data: string
let prebuilt: string
let port: number
let running: ChildProcess | undefined

const origin = () => `http://localhost:${port}`

function freePort(): Promise<number> {
    return new Promise(done => {
        const probe = createServer().listen(0, '127.0.0.1', () => {
            const address = probe.address()
            probe.close(() => done(typeof address === 'object' && address ? address.port : 0))
        })
    })
}

/** One start on `data`. It gives an operator of a new sign-in, so that each write has a fresh proof. */
async function start(env: Record<string, string | undefined>): Promise<Operator> {
    const args = ['serve', '--app', app, '--data', data, '--prebuilt', prebuilt]
    args.push('--port', String(port), '--public-url', origin())
    let output = ''
    const child = spawn(coreBinary(), args, { env: { ...process.env, ...env } })
    running = child
    child.stdout.on('data', chunk => {
        output += chunk
    })
    child.stderr.on('data', chunk => {
        output += chunk
    })
    // The server prints one ready line when it accepts requests
    while (!/"event":\s*"ready"/.test(output)) {
        if (child.exitCode !== null) throw new Error(`the server did not start:\n${output}`)
        await delay(100)
    }
    await createOwner()
    return createOperator({ fetch: await signedIn() })
}

/** The same values again are a success, so each start can ask. */
function createOwner(): Promise<void> {
    const args = ['auth', 'create-user', '--data', data, '--email', EMAIL, '--role', 'owner']
    args.push('--password-stdin')
    return new Promise((done, fail) => {
        const child = execFile(coreBinary(), args, (error, _stdout, stderr) =>
            error ? fail(new Error(stderr)) : done()
        )
        child.stdin?.end(PASSWORD)
    })
}

async function signedIn() {
    const answer = await fetch(`${origin()}/api/auth/sign-in`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: EMAIL, password: PASSWORD }),
    })
    if (!answer.ok) throw new Error(`the sign-in failed: ${answer.status} ${await answer.text()}`)
    const { accessToken } = (await answer.json()) as { accessToken: string }
    return (path: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers)
        headers.set('Authorization', `Bearer ${accessToken}`)
        return fetch(new URL(path, origin()), { ...init, headers })
    }
}

async function stop() {
    const child = running
    running = undefined
    if (!child || child.exitCode !== null) return
    const ended = new Promise(done => child.once('exit', done))
    child.kill('SIGTERM')
    await ended
}

beforeAll(async () => {
    data = mkdtempSync(join(tmpdir(), 'tinycld-restart-'))
    prebuilt = await serverBuild(inject('serverBuildDir'), coreBinary())
    port = await freePort()
})
afterAll(async () => {
    await stop()
    refusing.close()
    rmSync(data, { recursive: true, force: true })
})

const save = (operator: Operator, changes: Record<string, string | boolean>) =>
    createServerSave(
        operatorAccess(work => work(operator)),
        { fields: BACKUP_FIELDS, changes }
    ).run()

const backupRows = async (operator: Operator) =>
    (await operator.settings()).keys.filter(
        ({ key, stored }) => key.startsWith('backup.') && stored !== null
    )

/** An S3 service that refuses each request, as for a wrong key: the start then leaves S3 out. */
const refusing = createHttpServer((_request, response) => {
    response.writeHead(403, { 'Content-Type': 'application/xml' })
    response.end('<Error><Code>AccessDenied</Code><Message>no</Message></Error>')
})

const S3 = {
    schedule: 'day',
    time: '02:30',
    target: 's3',
    pathStyle: true,
    bucket: 'crew-backups',
    accessKeyId: 'AKEXAMPLE',
    secretAccessKey: 'a-secret',
}

const unused = async (operator: Operator) =>
    (await backupRows(operator)).filter(({ stored }) => stored?.ignored).map(({ key }) => key)

/** Restarts, and removes each row that the start left out: the server must take each removal. */
async function removesAllUnused(env: Record<string, string | undefined>) {
    await stop()
    const operator = await start(env)
    expect(await unused(operator)).toEqual(
        expect.arrayContaining(['backup.schedule', 'backup.target', 'backup.s3.endpoint'])
    )
    await removeUnused(
        operatorAccess(work => work(operator)),
        BACKUP_FIELDS
    )
    expect(await unused(operator)).toEqual([])
}

describe('stored values that a start did not use', () => {
    test('are all removed after an S3 place that does not answer', async () => {
        const operator = await start({ FERROBASE_BACKUP_KEY: BACKUP_KEY })
        await new Promise<void>(done => refusing.listen(0, '127.0.0.1', done))
        const { port: s3Port } = refusing.address() as AddressInfo
        await save(operator, { ...S3, endpoint: `http://127.0.0.1:${s3Port}` })
        await removesAllUnused({ FERROBASE_BACKUP_KEY: BACKUP_KEY })
    })

    test('are all removed after a start with no backup key', async () => {
        await stop()
        const operator = await start({ FERROBASE_BACKUP_KEY: BACKUP_KEY })
        await save(operator, { ...S3, endpoint: 'http://127.0.0.1:9' })
        // An undefined value is not passed to the child
        await removesAllUnused({ FERROBASE_BACKUP_KEY: undefined })
    })
})
