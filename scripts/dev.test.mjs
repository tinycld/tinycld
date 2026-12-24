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

/** `pnpm run dev` with one editor page. In place of the server, a process that ends with 3 when the file `go` is there. */
async function runningDev(t) {
    const app = tempApp(t)
    mkdirSync(join(app, PAGE), { recursive: true })
    writeFileSync(join(app, 'tsconfig.json'), '{}')
    writeFileSync(
        join(app, PAGE, 'index.html'),
        '<html><head></head><body><script src="entry.ts"></script></body></html>'
    )
    writeFileSync(join(app, PAGE, 'entry.ts'), 'console.log("page")')
    const go = join(app, 'go')
    const server = `const { existsSync } = require('node:fs')
setInterval(() => existsSync(${JSON.stringify(go)}) && process.exit(3), 20)`
    const source = `import { spawn } from 'node:child_process'
import { main } from ${JSON.stringify(import.meta.resolve('./dev.mjs'))}
process.on('SIGUSR2', () => { throw new Error('a crash') })
main(${JSON.stringify(app)}, {
    problemOf: () => undefined,
    spawnServer: () => spawn(process.execPath, ['--eval', ${JSON.stringify(server)}], { stdio: 'ignore' }),
})`
    // A process group of its own, so that the test can send a signal as Ctrl+C does
    const dev = spawn(process.execPath, ['--input-type=module', '--eval', source], {
        stdio: 'ignore',
        detached: true,
    })
    const ended = once(dev, 'exit').then(([code]) => code)
    t.after(() => runs(-dev.pid) && process.kill(-dev.pid, 'SIGKILL'))
    const output = join(app, PAGE, 'page.generated.ts')
    await until(() => existsSync(output) || dev.exitCode !== null)
    assert.equal(dev.exitCode, null, '`dev` ended before it built the page')
    // The server, and esbuild for the watch of the page
    const children = childrenOf(dev.pid)
    assert.ok(children.length >= 2)
    return { app, dev, ended, go, children }
}

test('after Ctrl+C no process stays, and the end is a success', LIMIT, async t => {
    const { app, dev, ended, children } = await runningDev(t)
    process.kill(-dev.pid, 'SIGINT')
    assert.equal(await ended, 0)
    await untilGone(children)
    assert.ok(!existsSync(join(app, DEV_PID_FILE)))
})

test('after a signal to `dev` alone no process stays', LIMIT, async t => {
    const { dev, ended, children } = await runningDev(t)
    dev.kill('SIGTERM')
    assert.equal(await ended, 0)
    await untilGone(children)
})

test('the end of the server ends `dev` with its exit code, and the watch', LIMIT, async t => {
    const { ended, go, children } = await runningDev(t)
    writeFileSync(go, '')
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
    // The end of the server can arrive before the signal of the same Ctrl+C
    assert.equal(exitCodeOf(null, { wasStopped: false, signal: 'SIGINT' }), 0)
})

test('a server that ends by itself gives its exit code, and 1 when a signal killed it', () => {
    assert.equal(exitCodeOf(0, { wasStopped: false }), 0)
    assert.equal(exitCodeOf(2, { wasStopped: false }), 2)
    assert.equal(exitCodeOf(null, { wasStopped: false, signal: 'SIGKILL' }), 1)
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
