// The web build of `check` and `e2e`: `ferrobase build`, where each warning but one is a failure.
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { withLock } from './clone-lock.mjs'
import { linksProblem } from './fixture-links.mjs'

// The app needs vite.config.ts for the native projects, so this one warning is expected in each build
const EXPECTED = 'vite_config_ignored'

// Beside `../build`, because Ferrobase refuses maps inside it. No server serves them: they hold our source text.
export const MAPS_DIR = '../build-maps'

/**
 * Each build replaces both directories, so the maps are always those of the files in `out`. It refuses linked fixture
 * packages, unless the caller linked them itself (`hasFixtures`).
 */
export function buildApp(appDir, { hasFixtures = false, out = '../build', maps = MAPS_DIR } = {}) {
    const problem = hasFixtures ? undefined : linksProblem(appDir)
    if (problem) return { status: 'failed', output: problem }
    const binary = resolve(appDir, '../ferrobase/ferrobase')
    const args = ['build', '--app', '.', '--out', out, '--source-maps', maps, '--json']
    const result = spawnSync(binary, args, {
        cwd: appDir,
        // The progress lines of the build are not warnings, and each line that is left is a failure
        env: { ...process.env, RUST_LOG: 'warn' },
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
    })
    if (result.error) {
        return { status: 'failed', output: `cannot run ${binary}: ${result.error.message}` }
    }
    return buildOutcome(result)
}

/**
 * The build of `check`: it holds the lock of the clone for the build and for `read`, which gets the outcome and reads
 * `../build`. Another run would write over it between the two.
 */
export async function lockedBuild(appDir, read) {
    try {
        return await withLock(appDir, async () => {
            const outcome = buildApp(appDir)
            await read(outcome)
            return outcome
        })
    } catch (error) {
        return { status: 'failed', output: error.message }
    }
}

export function buildOutcome({ status, signal, stdout, stderr }) {
    const result = parse(stdout)
    const hasList = Array.isArray(result?.warnings)
    const warnings = hasList ? result.warnings : []
    const expected = warnings.filter(warning => warning.code === EXPECTED)
    const others = warnings.filter(warning => warning.code !== EXPECTED)
    // Stderr has the same warnings as text
    const rest = expected
        .reduce((text, { message }) => text.replace(`warning: ${message}\n`, ''), stderr)
        .trim()

    if (status !== 0) {
        const end = signal ? `stopped by signal ${signal}` : `exit code ${status}`
        return { status: 'failed', output: rest || stdout || end }
    }
    // Without the list, nobody knows if the build had a warning
    if (!hasList) {
        const text = ['ferrobase build --json gave no JSON result', rest || stdout]
        return { status: 'failed', output: text.join('\n') }
    }
    if (others.length === 0 && rest === '') return { status: 'ok' }
    const codes = others.map(({ code, message }) => `${code}: ${message}`)
    return { status: 'failed', output: [...codes, rest].filter(Boolean).join('\n') }
}

// A build that a signal or a crash stopped has no complete JSON
function parse(text) {
    try {
        return JSON.parse(text)
    } catch {
        return undefined
    }
}
