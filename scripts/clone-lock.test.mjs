import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { after, test } from 'node:test'
import { LOCK_FILE, takeLock, withLock } from './clone-lock.mjs'

const MODULE = resolve(import.meta.dirname, 'clone-lock.mjs')
const scratch = mkdtempSync(join(tmpdir(), 'tinycld-clone-lock-'))
const children = []
after(() => {
    for (const child of children) child.kill('SIGKILL')
    rmSync(scratch, { recursive: true, force: true })
})

function makeApp(content) {
    const app = mkdtempSync(join(scratch, 'app-'))
    mkdirSync(join(app, '.ferrobase'))
    if (content !== undefined) writeFileSync(join(app, LOCK_FILE), content)
    return app
}

const holderOf = app => JSON.parse(readFileSync(join(app, LOCK_FILE), 'utf8'))
const filesOf = app => readdirSync(join(app, '.ferrobase'))
const gonePid = () => spawnSync(process.execPath, ['--eval', '']).pid
const staleContent = () =>
    `${JSON.stringify({ pid: gonePid(), command: 'node scripts/e2e.mjs' })}\n`

/** A process that runs `source`, with `takeLock` and `withLock`, and its lines. */
function start(source, app) {
    const code = `import { existsSync } from 'node:fs'
import { takeLock, withLock } from ${JSON.stringify(MODULE)}
const app = ${JSON.stringify(app)}
${source}`
    const child = spawn(process.execPath, ['--input-type=module', '--eval', code], {
        stdio: ['ignore', 'pipe', 'inherit'],
    })
    children.push(child)
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    return { child, line: async () => (await lines.next()).value }
}

test('the lock names the process and its command, and `release` removes it', () => {
    const app = makeApp()
    const release = takeLock(app)
    assert.equal(holderOf(app).pid, process.pid)
    assert.match(holderOf(app).command, /clone-lock\.test\.mjs/)
    release()
    assert.deepEqual(filesOf(app), [])
    release()
})

test('a second run is refused with the holder, its command and the file to delete', () => {
    const app = makeApp()
    const release = takeLock(app)
    assert.throws(() => takeLock(app), {
        message: new RegExp(
            `process ${process.pid}, \`node [^\`]*clone-lock\\.test\\.mjs[^\`]*\`.*delete \\.ferrobase/fixtures\\.pid`
        ),
    })
    assert.equal(holderOf(app).pid, process.pid)
    assert.deepEqual(filesOf(app), ['fixtures.pid'])
    release()
})

test('takes over from a process that is gone, and from a file with no holder in it', () => {
    for (const content of [staleContent(), '', 'no holder\n']) {
        const app = makeApp(content)
        const release = takeLock(app)
        assert.equal(holderOf(app).pid, process.pid)
        assert.deepEqual(filesOf(app), ['fixtures.pid'])
        release()
    }
})

test('a process that got the pid of the holder later does not hold the lock', async () => {
    const other = start('setInterval(() => {}, 1000)', makeApp())
    const holder = { pid: other.child.pid, command: 'node scripts/e2e.mjs' }
    const old = makeApp(JSON.stringify({ ...holder, started: 'Mon Jan  1 00:00:00 2001' }))
    takeLock(old)()
    // With no start time there is only the pid, and that process runs
    assert.throws(() => takeLock(makeApp(JSON.stringify(holder))), /holds packages\//)
})

test('of two that see one stale lock, the second to claim it is refused', () => {
    const app = makeApp(staleContent())
    let release
    const beforeClaim = () => {
        release = takeLock(app)
    }
    assert.throws(() => takeLock(app, { beforeClaim }), /holds packages\//)
    assert.equal(holderOf(app).pid, process.pid)
    assert.deepEqual(filesOf(app), ['fixtures.pid'])
    release()
})

test('of many processes that start at one time on a stale lock, exactly one gets it', async () => {
    for (let round = 0; round < 5; round += 1) {
        const app = makeApp(staleContent())
        const go = join(app, 'go')
        const racers = Array.from({ length: 6 }, () =>
            start(
                `console.log('ready')
while (!existsSync(${JSON.stringify(go)})) {}
try { takeLock(app); console.log('won') } catch (error) { console.log(error.message) }
setInterval(() => {}, 1000)`,
                app
            )
        )
        for (const racer of racers) assert.equal(await racer.line(), 'ready')
        writeFileSync(go, '')
        const results = await Promise.all(racers.map(racer => racer.line()))
        assert.equal(results.filter(result => result === 'won').length, 1, results.join('\n'))
        for (const result of results) {
            if (result !== 'won') assert.match(result, /\.ferrobase\/fixtures\.pid/)
        }
        for (const racer of racers) racer.child.kill('SIGKILL')
    }
})

test('`release` keeps the lock of another run', () => {
    const app = makeApp()
    const release = takeLock(app)
    writeFileSync(join(app, LOCK_FILE), 'other\n')
    release()
    assert.equal(readFileSync(join(app, LOCK_FILE), 'utf8'), 'other\n')
})

test('`withLock` releases after a result and after an error', async () => {
    const app = makeApp()
    assert.equal(await withLock(app, () => holderOf(app).pid), process.pid)
    assert.ok(!existsSync(join(app, LOCK_FILE)))
    const failing = () => {
        throw new Error('no build')
    }
    await assert.rejects(withLock(app, failing), /no build/)
    assert.ok(!existsSync(join(app, LOCK_FILE)))
})

test('`withLock` releases after a signal, and then lets the signal end the process', async () => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        const app = makeApp()
        const run = start(
            `await withLock(app, async () => {
    console.log('held')
    await new Promise(done => setTimeout(done, 300))
})
console.log('not reached')
setInterval(() => {}, 1000)`,
            app
        )
        assert.equal(await run.line(), 'held')
        const ended = new Promise(done => run.child.once('exit', (_code, end) => done(end)))
        run.child.kill(signal)
        assert.equal(await ended, signal)
        assert.deepEqual(filesOf(app), [])
    }
})
