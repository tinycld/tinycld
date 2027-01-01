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
} from '@tinycld/core/client/internal/lib/operator/server-save'
import { serverBuild } from '@tinycld/core/server/internal/server-build'
import { app, coreBinary } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, test } from 'vitest'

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
    prebuilt = await serverBuild(inject('serverBuildDir'), coreBinary())
    port = await freePort()
    await new Promise<void>(done => fakeS3.listen(0, '127.0.0.1', done))
    endpoint = `http://127.0.0.1:${(fakeS3.address() as AddressInfo).port}`
})
beforeEach(() => {
    data = mkdtempSync(join(tmpdir(), 'tinycld-restart-'))
    s3.takesEach = false
})
afterEach(async () => {
    await stop()
    rmSync(data, { recursive: true, force: true })
})
afterAll(() => {
    fakeS3.close()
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

/**
 * An S3 service that takes the bucket only for the access key `AKGOOD`, or for each key while
 * `takesEach`. A refusal makes the start leave the stored S3 values out.
 */
const s3 = { takesEach: false }
const fakeS3 = createHttpServer((request, response) => {
    // The request is signed in its query
    const isTaken = s3.takesEach || request.url?.includes('Credential=AKGOOD%2F')
    response.writeHead(isTaken ? 200 : 403)
    response.end()
})
let endpoint: string

const S3 = {
    schedule: 'day',
    time: '02:30',
    target: 's3',
    pathStyle: true,
    bucket: 'crew-backups',
    accessKeyId: 'AKWRONG',
    secretAccessKey: 'a-secret',
}
const STORED = [
    'backup.s3.accessKeyId',
    'backup.s3.bucket',
    'backup.s3.endpoint',
    'backup.s3.pathStyle',
    'backup.schedule',
    'backup.target',
]

const unused = async (operator: Operator) =>
    (await backupRows(operator))
        .filter(({ stored }) => stored?.ignored)
        .map(({ key }) => key)
        .sort()

/** The keys whose stored value the server works with. */
const inUse = async (operator: Operator) =>
    (await backupRows(operator))
        .filter(({ secret, stored, pending }) => !secret && !stored?.ignored && !pending)
        .map(({ key }) => key)
        .sort()

async function restart(env: Record<string, string | undefined>): Promise<Operator> {
    await stop()
    return start(env)
}

const WITH_KEY = { FERROBASE_BACKUP_KEY: BACKUP_KEY }

/** A first start with S3 and hours stored, which the server refuses at the next start. */
async function storeS3() {
    const first = await start(WITH_KEY)
    await save(first, { ...S3, endpoint })
}

describe('stored values that a start did not use', () => {
    test('are all in use after one value is corrected and a restart', async () => {
        await storeS3()
        const second = await restart(WITH_KEY)
        expect(await unused(second)).toEqual(STORED)
        await save(second, { accessKeyId: 'AKGOOD' })
        expect(await inUse(await restart(WITH_KEY))).toEqual(STORED)
    })

    test('are all in use after a restart when the reason is gone', async () => {
        await storeS3()
        expect(await unused(await restart(WITH_KEY))).toEqual(STORED)
        s3.takesEach = true
        expect(await inUse(await restart(WITH_KEY))).toEqual(STORED)
    })

    test('can be turned off by the normal save, with no backup key', async () => {
        await storeS3()
        // An undefined value is not passed to the child
        const second = await restart({ FERROBASE_BACKUP_KEY: undefined })
        expect(await unused(second)).toContain('backup.schedule')
        // Values of the section in the same save: the server cannot check them before the target
        await save(second, { target: 'local', keep: '30', accessKeyId: 'AKNEW' })
        await save(second, { schedule: 'never' })
        const rows = (await backupRows(second)).map(({ key }) => key)
        expect(rows).not.toContain('backup.schedule')
        expect(rows).toContain('backup.s3.bucket')
    })
})
