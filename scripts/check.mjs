// The one check of this app: each step runs, also after a failure, so one run shows each problem.
//   pnpm run check [--package <name>]
import { spawnSync } from 'node:child_process'
import {
    copyFileSync,
    cpSync,
    existsSync,
    globSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
    symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FERROBASE_DIR = resolve(APP_DIR, '../ferrobase')
const FERROBASE = join(FERROBASE_DIR, 'ferrobase')

// pnpm can hand the `--` of `pnpm run check -- --package x` to the script
const args = process.argv.slice(2).filter(arg => arg !== '--')
const only = parseArgs({ args, options: { package: { type: 'string' } } }).values.package
// A name with no directory would run nothing and pass
if (only !== undefined && !existsSync(join(APP_DIR, 'packages', only, 'manifest.ts'))) {
    console.error(`no package in packages/: ${only}`)
    process.exit(1)
}
const scope = only === undefined ? [] : [`packages/${only}/`]

function run(command, commandArgs, { cwd = APP_DIR, env = {} } = {}) {
    const result = spawnSync(command, commandArgs, {
        cwd,
        env: { ...process.env, ...env },
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
    })
    if (result.status === 0) return { status: 'ok' }
    const output = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')
    return { status: 'failed', output }
}

const skipped = reason => ({ status: 'skipped', reason })
const bin = (name, commandArgs, options) =>
    run(join(APP_DIR, 'node_modules/.bin', name), commandArgs, options)
const ferrobase = (...commandArgs) => run(FERROBASE, [...commandArgs, '--app', '.'])

function listSpecs() {
    if (!existsSync(join(APP_DIR, 'playwright.config.ts')))
        return skipped('no playwright.config.ts')
    // Playwright fails when a filter matches no spec
    if (
        only !== undefined &&
        globSync(`packages/${only}/**/*.spec.ts`, { cwd: APP_DIR }).length === 0
    ) {
        return skipped(`no spec in packages/${only}`)
    }
    return bin('playwright', ['test', '--list', ...scope])
}

// pnpm-lock.core.yaml is the lockfile of core alone: a clone in packages/ adds dependencies that it must not hold.
// pnpm compares it in a scratch copy, because it reads only pnpm-lock.yaml, which here is local state.
function lockfile() {
    const packagesDir = join(APP_DIR, 'packages')
    const members = existsSync(packagesDir)
        ? readdirSync(packagesDir).filter(name => !name.startsWith('.'))
        : []
    const features = members.filter(name => name !== 'core')
    if (features.length > 0) return skipped(`packages/ holds ${features.join(', ')}`)

    const scratch = mkdtempSync(join(tmpdir(), 'tinycld-lockfile-'))
    try {
        const app = join(scratch, 'app')
        mkdirSync(app)
        // `@ferrobase/client` is `link:../ferrobase/client`
        symlinkSync(FERROBASE_DIR, join(scratch, 'ferrobase'))
        for (const file of ['package.json', 'pnpm-workspace.yaml', 'patches']) {
            cpSync(join(APP_DIR, file), join(app, file), { recursive: true })
        }
        copyFileSync(join(APP_DIR, 'pnpm-lock.core.yaml'), join(app, 'pnpm-lock.yaml'))
        for (const name of members) {
            const manifest = join('packages', name, 'package.json')
            if (!existsSync(join(APP_DIR, manifest))) continue
            mkdirSync(join(app, 'packages', name), { recursive: true })
            copyFileSync(join(APP_DIR, manifest), join(app, manifest))
        }
        return run(
            'pnpm',
            [
                // The release age of a version needs registry data. Nothing is installed here.
                '--config.minimum-release-age=0',
                'install',
                '--frozen-lockfile',
                '--lockfile-only',
                '--offline',
                '--ignore-scripts',
            ],
            { cwd: app }
        )
    } finally {
        rmSync(scratch, { recursive: true, force: true })
    }
}

const steps = [
    ['ferrobase types', () => ferrobase('types')],
    ['ferrobase package check', () => ferrobase('package', 'check')],
    ['ferrobase migrate check', () => ferrobase('migrate', 'check')],
    ['tsc --noEmit', () => bin('tsc', ['--noEmit'])],
    // A package of only Markdown or SQL has no file for Biome
    ['biome check', () => bin('biome', ['check', '--no-errors-on-unmatched', ...scope])],
    ['node --test', () => run(process.execPath, ['--test', 'scripts/**/*.test.mjs'])],
    ['vitest run', () => bin('vitest', ['run', ...scope], { env: { FERROBASE_BIN: FERROBASE } })],
    ['ferrobase build', () => ferrobase('build', '--out', '../build')],
    ['playwright test --list', listSpecs],
    ['core isolation', () => run(process.execPath, ['scripts/core-isolation.mjs'])],
    ['lockfile', lockfile],
]

for (const [name, step] of steps) {
    const { status, reason, output } = step()
    console.log(`${status.padEnd(8)}${name}${reason ? `: ${reason}` : ''}`)
    if (output) console.log(output.trimEnd())
    if (status === 'failed') process.exitCode = 1
}
