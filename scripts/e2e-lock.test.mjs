import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
    mkdirSync,
    mkdtempSync,
    readdirSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { otherE2eRun, takeE2eLock } from './e2e-lock.mjs'
import { clearFixtures, linkFixtures } from './link-fixtures.mjs'

let app
let started

const packages = () => readdirSync(join(app, 'packages')).sort()
const lockOf = pid => join(app, 'tmp', `e2e-${pid}.lock`)

/** A process that waits, with the arguments of a real one. */
async function start(file, ...args) {
    writeFileSync(join(app, file), '#!/bin/sh\necho started\nread line\n')
    const child = spawn('/bin/sh', [join(app, file), ...args], { cwd: app })
    started.push(child)
    await once(child.stdout, 'data')
    return child
}

beforeEach(() => {
    started = []
    app = realpathSync(mkdtempSync(join(tmpdir(), 'tinycld-e2e-lock-')))
    for (const dir of ['packages/core', 'tests/fixtures/packages/onestub', 'tmp']) {
        mkdirSync(join(app, dir), { recursive: true })
    }
    writeFileSync(join(app, 'tests/fixtures/packages/onestub/manifest.ts'), '')
})
afterEach(async () => {
    for (const child of started) {
        if (child.exitCode !== null || child.signalCode !== null) continue
        child.kill()
        await once(child, 'exit')
    }
    rmSync(app, { recursive: true, force: true })
})

test('a run takes the lock and gives it back', () => {
    rmSync(join(app, 'tmp'), { recursive: true })
    const release = takeE2eLock(app)
    assert.deepEqual(readdirSync(join(app, 'tmp')), [`e2e-${process.pid}.lock`])
    // Its own lock is not the one of another run
    assert.equal(otherE2eRun(app), undefined)
    release()
    assert.deepEqual(readdirSync(join(app, 'tmp')), [])
})

test('a second run stops with the id of the first one, and leaves no lock', async () => {
    const first = await start('e2e.mjs')
    writeFileSync(lockOf(first.pid), '')
    assert.throws(() => takeE2eLock(app), new RegExp(`process ${first.pid} is an e2e run`))
    assert.deepEqual(readdirSync(join(app, 'tmp')), [`e2e-${first.pid}.lock`])
})

test('the lock of a process that is gone, or that is another program now, does not block', async () => {
    const other = await start('another.mjs')
    writeFileSync(lockOf(other.pid), '')
    writeFileSync(lockOf(spawnSync('true').pid), '')
    const release = takeE2eLock(app)
    assert.deepEqual(readdirSync(join(app, 'tmp')), [`e2e-${process.pid}.lock`])
    release()
})

test('takes away the links of a stopped run, and no other one', () => {
    linkFixtures(app)
    mkdirSync(join(app, 'packages/widgets'))
    mkdirSync(join(app, 'elsewhere'))
    symlinkSync('../elsewhere', join(app, 'packages/gadgets'))
    assert.equal(clearFixtures(app), true)
    assert.deepEqual(packages(), ['core', 'gadgets', 'widgets'])
    assert.equal(clearFixtures(app), false)
})

test('keeps the links that an e2e run uses, and stops', async () => {
    linkFixtures(app)
    const run = await start('e2e.mjs')
    writeFileSync(lockOf(run.pid), '')
    assert.throws(() => clearFixtures(app), new RegExp(`process ${run.pid} is an e2e run`))
    assert.deepEqual(packages(), ['core', 'onestub'])
})

test('keeps the links that a dev server uses, and stops. With no link, the server is no problem', async () => {
    const dev = await start('ferrobase', 'dev', '--app', '.')
    clearFixtures(app)
    linkFixtures(app)
    assert.throws(() => clearFixtures(app), new RegExp(`process ${dev.pid} is .ferrobase dev`))
    assert.deepEqual(packages(), ['core', 'onestub'])
})
