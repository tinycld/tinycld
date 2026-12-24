import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { LOCK_FILE, takeLock } from './clone-lock.mjs'
import { exitCodeOf, startServer } from './dev.mjs'
import { DEV_PID_FILE, holdFixtures } from './fixture-links.mjs'
import { tempApp } from './temp-app.mjs'

test('a stop that the user asked for is a success', () => {
    // A server that the signal killed has no exit code
    assert.equal(exitCodeOf(null, { wasStopped: true }), 0)
    assert.equal(exitCodeOf(130, { wasStopped: true }), 0)
})

test('a server that ends by itself gives its exit code, and 1 when a signal killed it', () => {
    assert.equal(exitCodeOf(0, { wasStopped: false }), 0)
    assert.equal(exitCodeOf(2, { wasStopped: false }), 2)
    assert.equal(exitCodeOf(null, { wasStopped: false }), 1)
})

test('the check of the links and the write of the pid file are under the lock of the clone', t => {
    const app = tempApp(t)
    let checked = 0
    const locked = () => {
        assert.throws(() => holdFixtures(app), /holds packages\//)
        checked += 1
    }
    const server = startServer(app, {
        problemOf: locked,
        spawnServer: () => {
            locked()
            // A process that runs, as the server does
            return { pid: process.pid }
        },
    })
    assert.equal(server.pid, process.pid)
    assert.equal(checked, 2)
    assert.equal(readFileSync(join(app, DEV_PID_FILE), 'utf8'), `${process.pid}\n`)
    assert.ok(!existsSync(join(app, LOCK_FILE)))
    const e2e = holdFixtures(app)
    assert.throws(() => e2e.link(), /a dev server runs/)
    e2e.release()
})

test('the server does not start while another run holds the clone, or with a problem', t => {
    const app = tempApp(t)
    const spawnServer = () => assert.fail('no server can start')
    const release = takeLock(app)
    assert.throws(() => startServer(app, { spawnServer }), /holds packages\//)
    release()
    const problemOf = () => 'no binary'
    assert.throws(() => startServer(app, { problemOf, spawnServer }), /no binary/)
    assert.ok(!existsSync(join(app, LOCK_FILE)))
})
