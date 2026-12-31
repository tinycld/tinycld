import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// The workflow that a feature repo copies. It does not run here, so this reads its text.
const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const workflow = readFileSync(join(APP_DIR, 'docs/v1/feature-ci.yml'), 'utf8')

/** The text of each job, by its name. */
const jobs = Object.fromEntries(
    workflow
        .slice(workflow.indexOf('\njobs:\n'))
        .split(/^ {2}(?=[\w-]+:\n)/m)
        .slice(1)
        .map(text => [text.slice(0, text.indexOf(':')), text])
)

test('the workflow builds the bundle of the app with the feature for iOS and Android', () => {
    const { native } = jobs
    assert.ok(native, Object.keys(jobs).join())
    for (const platform of ['ios', 'android']) {
        const build = new RegExp(`ferrobase build-native --app \\. --platform ${platform} .*$`, 'm')
        const [command] = build.exec(native) ?? []
        assert.ok(command, platform)
        // Plain JavaScript does not go through the Hermes compiler
        assert.doesNotMatch(command, /--plain-js/)
    }
    assert.match(native, /path: ws\/tinycld\/packages\/\$\{\{ env\.PACKAGE \}\}/)
    assert.match(native, /name: Clone the peers/)
})

/** Runs the script of the required check with these results of its jobs. */
function checkJob(results) {
    const script = jobs.check.slice(jobs.check.indexOf('run: |\n') + 'run: |\n'.length)
    return spawnSync('bash', ['-e', '-c', script], { env: results, encoding: 'utf8' }).status
}

test('the required check passes only when the check and the native bundles passed', () => {
    assert.match(jobs.check, /needs: \[check-run, native\]/)
    assert.match(jobs.check, /CHECK_RUN: \$\{\{ needs\.check-run\.result \}\}/)
    assert.match(jobs.check, /NATIVE: \$\{\{ needs\.native\.result \}\}/)
    assert.equal(checkJob({ CHECK_RUN: 'success', NATIVE: 'success' }), 0)
    for (const other of ['failure', 'skipped', 'cancelled']) {
        assert.notEqual(checkJob({ CHECK_RUN: other, NATIVE: 'success' }), 0, other)
        assert.notEqual(checkJob({ CHECK_RUN: 'success', NATIVE: other }), 0, other)
    }
})
