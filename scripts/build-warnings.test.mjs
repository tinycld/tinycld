import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildApp, buildOutcome, lockedBuild } from './build-warnings.mjs'
import { LOCK_FILE, takeLock } from './clone-lock.mjs'
import { holdFixtures } from './fixture-links.mjs'
import { tempApp } from './temp-app.mjs'

// The app of the test has no Ferrobase beside it, so a build that starts says "cannot run"
test('the build of `check` is refused while an e2e run holds the clone', async t => {
    const app = tempApp(t)
    const e2e = holdFixtures(app)
    const { status, output } = await lockedBuild(app, () => assert.fail('nothing was built'))
    assert.equal(status, 'failed')
    assert.match(output, new RegExp(`process ${process.pid},`))
    e2e.release()
})

test('the build of `check` holds the clone until its reader is done, and then lets go', async t => {
    const app = tempApp(t)
    let refused
    const outcome = await lockedBuild(app, () => {
        assert.throws(() => holdFixtures(app), /holds packages\//)
        refused = true
    })
    assert.match(outcome.output, /^cannot run /)
    assert.ok(refused)
    assert.ok(!existsSync(join(app, LOCK_FILE)))
    takeLock(app)()
})

test('a build is refused while a fixture package is linked', t => {
    const { status, output } = buildApp(tempApp(t, { isLinked: true }))
    assert.equal(status, 'failed')
    assert.match(output, /packages\/notestub is a link to a fixture package/)
})

test('a run that linked the fixtures itself builds them', t => {
    const { output } = buildApp(tempApp(t, { isLinked: true }), { hasFixtures: true })
    assert.match(output, /^cannot run /)
})

// Recorded from `ferrobase build --app . --out ../build --json` at the pin of 2026-12-21, without the file lists
const VITE = {
    code: 'vite_config_ignored',
    message:
        'vite.config.ts is not read: Ferrobase builds with its own settings and runs no Vite plugin; remove the file, or keep it for tools that need it',
    file: 'vite.config.ts',
}
const VITE_LINE = `warning: ${VITE.message}\n`
const stdoutWith = warnings =>
    `${JSON.stringify({ entry: 'assets/entry-BzFELywX.js', formatVersion: 4, out: '../build', durationMs: 3506, warnings })}\n`

const OTHER = {
    code: 'react_compiler_failed',
    message: 'cannot compile',
    file: 'app/x.tsx',
    line: 1,
    column: 2,
}
const OTHER_LINE = 'warning: app/x.tsx:1:2: cannot compile\n'

test('a build with only the expected warning is ok and says nothing', () => {
    const recorded = { status: 0, stdout: stdoutWith([VITE]), stderr: VITE_LINE }
    assert.deepEqual(buildOutcome(recorded), { status: 'ok' })
})

test('another warning fails the step and is shown', () => {
    const stdout = stdoutWith([VITE, OTHER])
    const { status, output } = buildOutcome({ status: 0, stdout, stderr: VITE_LINE + OTHER_LINE })
    assert.equal(status, 'failed')
    assert.match(output, /react_compiler_failed: cannot compile/)
    assert.match(output, /app\/x\.tsx:1:2/)
    assert.doesNotMatch(output, /vite\.config/)
})

test('a line of the log that is not in the JSON fails the step', () => {
    const stderr = `${VITE_LINE}WARN something else\n`
    assert.deepEqual(buildOutcome({ status: 0, stdout: stdoutWith([VITE]), stderr }), {
        status: 'failed',
        output: 'WARN something else',
    })
})

test('a failed build shows its errors', () => {
    const stdout = `${JSON.stringify({ error: { code: 'syntax_error', message: 'no' }, warnings: [VITE] })}\n`
    const stderr = `${VITE_LINE}error: app/x.tsx:1:1: no\n`
    assert.deepEqual(buildOutcome({ status: 1, stdout, stderr }), {
        status: 'failed',
        output: 'error: app/x.tsx:1:1: no',
    })
})

test('exit 0 with no JSON result, or with no list of warnings, fails the step', () => {
    for (const stdout of ['../build\n', '{"out":"../build"}', 'null', '']) {
        const { status, output } = buildOutcome({ status: 0, stdout, stderr: '' })
        assert.equal(status, 'failed', stdout)
        assert.equal(output, `ferrobase build --json gave no JSON result\n${stdout}`)
    }
})

test('a build that a signal stopped with no output names the signal', () => {
    const outcome = buildOutcome({ status: null, signal: 'SIGKILL', stdout: '', stderr: '' })
    assert.deepEqual(outcome, { status: 'failed', output: 'stopped by signal SIGKILL' })
})

test('a build that stopped with half a result shows what it wrote', () => {
    const outcome = buildOutcome({ status: null, stdout: '{"out"', stderr: '' })
    assert.deepEqual(outcome, { status: 'failed', output: '{"out"' })
})
