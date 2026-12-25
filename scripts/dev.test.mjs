import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { LOCK_FILE, runs, takeLock } from './clone-lock.mjs'
import { exitCodeOf, startServer } from './dev.mjs'
import { DEV_PID_FILE, holdFixtures } from './fixture-links.mjs'
import { tempApp } from './temp-app.mjs'
import { childrenOf, until, untilGone } from './test-processes.mjs'

const LIMIT = { timeout: 60_000 }
const PAGE = 'packages/widgets/client/editor-page'

/**
 * In place of the server, a process that ends with 3 when the file `go` is there. It makes the file `signals` when it
 * listens for signals, and writes each one there. It stops some time after the first one, and does not stop at SIGHUP,
 * as `ferrobase dev`.
 */
const SERVER = `const { appendFileSync, existsSync } = require('node:fs')
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {
    appendFileSync('signals', signal + ' ')
    if (signal !== 'SIGHUP') setTimeout(() => process.exit(130), 200)
})
appendFileSync('signals', '')
setInterval(() => existsSync('go') && process.exit(3), 20)`

/** `pnpm run dev` with one editor page. */
async function runningDev(t) {
    const app = tempApp(t)
    mkdirSync(join(app, PAGE), { recursive: true })
    writeFileSync(join(app, 'tsconfig.json'), '{}')
    writeFileSync(
        join(app, PAGE, 'index.html'),
        '<html><head></head><body><script src="entry.ts"></script></body></html>'
    )
    writeFileSync(join(app, PAGE, 'entry.ts'), 'console.log("page")')
    const source = `import { spawn } from 'node:child_process'
import { main } from ${JSON.stringify(import.meta.resolve('./dev.mjs'))}
process.on('SIGUSR2', () => { throw new Error('a crash') })
main(${JSON.stringify(app)}, {
    problemOf: () => undefined,
    spawnServer: options => spawn(process.execPath, ['--eval', ${JSON.stringify(SERVER)}], options),
})`
    // A process group of its own, so that the test can send a signal as Ctrl+C does
    const dev = spawn(process.execPath, ['--input-type=module', '--eval', source], {
        cwd: app,
        stdio: 'ignore',
        detached: true,
    })
    const ended = once(dev, 'exit').then(([code]) => code)
    const started = [dev.pid]
    t.after(() => started.filter(runs).map(pid => process.kill(pid, 'SIGKILL')))
    const output = join(app, PAGE, 'page.generated.ts')
    const received = join(app, 'signals')
    // A signal before the server listens for it ends the server, and no file says so
    await until(() => (existsSync(output) && existsSync(received)) || dev.exitCode !== null)
    assert.equal(dev.exitCode, null, '`dev` ended before it built the page')
    // The server, and esbuild for the watch of the page
    const children = childrenOf(dev.pid)
    assert.ok(children.length >= 2)
    started.push(...children)
    const signals = () => readFileSync(received, 'utf8')
    return { app, dev, ended, children, signals }
}

// `ferrobase dev` closes its database only when it gets one signal: the second one ends it at once
test('Ctrl+C gives the server one signal, and no process stays', LIMIT, async t => {
    const { app, dev, ended, children, signals } = await runningDev(t)
    process.kill(-dev.pid, 'SIGINT')
    assert.equal(await ended, 0)
    await untilGone(children)
    assert.equal(signals(), 'SIGINT ')
    assert.ok(!existsSync(join(app, DEV_PID_FILE)))
})

test('after a signal to `dev` alone no process stays', LIMIT, async t => {
    const { dev, ended, children, signals } = await runningDev(t)
    dev.kill('SIGTERM')
    assert.equal(await ended, 0)
    await untilGone(children)
    assert.equal(signals(), 'SIGTERM ')
})

test('after the end of the terminal no process stays', LIMIT, async t => {
    const { dev, ended, children, signals } = await runningDev(t)
    process.kill(-dev.pid, 'SIGHUP')
    assert.equal(await ended, 0)
    await untilGone(children)
    assert.equal(signals(), 'SIGTERM ')
})

test('after a kill of `dev` and its group no process stays', LIMIT, async t => {
    const { dev, ended, children, signals } = await runningDev(t)
    process.kill(-dev.pid, 'SIGKILL')
    await ended
    await untilGone(children)
    assert.equal(signals(), 'SIGTERM ')
})

test('the end of the server ends `dev` with its exit code, and the watch', LIMIT, async t => {
    const { app, ended, children } = await runningDev(t)
    writeFileSync(join(app, 'go'), '')
    assert.equal(await ended, 3)
    await untilGone(children)
})

test('after a crash of `dev` no process stays', LIMIT, async t => {
    const { dev, ended, children } = await runningDev(t)
    dev.kill('SIGUSR2')
    assert.notEqual(await ended, 0)
    await untilGone(children)
})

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
