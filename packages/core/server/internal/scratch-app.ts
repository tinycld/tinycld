import { spawnSync } from 'node:child_process'
import {
    cpSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../../..')
const binary = process.env.FERROBASE_BIN ?? resolve(root, '../ferrobase/ferrobase')

const MANIFEST = `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'widgets',
    version: '1.0.0',
    description: 'Widgets',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
})
`

export interface ScratchApp {
    /** The root of the copy, for `startServer`. */
    dir: string
    /** The server binary, for `startServer`. */
    binary: string
    /** Runs a command of the server binary on the app. It throws with the output when the command fails. */
    run: (command: string[], env?: Record<string, string>) => string
    /** Seeds a new data directory with the environment `test`, and gives the log. */
    seed: (name: string, env?: Record<string, string>) => string
    remove: () => void
}

/**
 * A copy of the app with only core and one feature package, `widgets`. `files` has the text of each file of `widgets`,
 * by its path in the package. For a test of code that must run in the engine of the server.
 */
export function makeScratchApp(files: Record<string, string>): ScratchApp {
    const app = copyApp()
    for (const [path, text] of Object.entries({ 'manifest.ts': MANIFEST, ...files })) {
        const file = join(app.dir, 'packages/widgets', path)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, text)
    }
    return app
}

// The files of a fixture package that `.gitignore` of the app names. A check or an e2e run leaves them there. Without them,
// the copy is the same as in a new clone.
const GENERATED = new Set([
    'tsconfig.ferrobase.json',
    'ferrobase-optional.d.ts',
    'ferrobase-slots.ts',
    'server/ferrobase-env.d.ts',
    'server/ferrobase-fields.ts',
    'server/tsconfig.json',
])

/** A copy of the app with only core and one package of `tests/fixtures/packages`. */
export function makeFixtureApp(name: string): ScratchApp {
    const app = copyApp()
    const copy = join(app.dir, 'packages', name)
    const fixture = join(root, 'tests/fixtures/packages', name)
    const isKept = (path: string) => !GENERATED.has(relative(fixture, path))
    cpSync(fixture, copy, { recursive: true, filter: isKept })
    // Its `tsconfig.json` extends this generated file (`startProjects` of `scripts/type-files.mjs`)
    writeFileSync(join(copy, 'tsconfig.ferrobase.json'), '{}')
    return app
}

// What a package directory holds that is not a part of the package. `tests/` has its fixture packages
const NOT_COPIED = new Set(['node_modules', '.git', 'tests'])

/**
 * A copy of the app with only core and the packages of `directories`, each with the name of its directory: a feature and
 * the fixture packages that its server test needs. The app has an empty page, so `startServer` runs on it.
 */
export function makeFeatureApp(...directories: string[]): ScratchApp {
    const names = directories.map(directory => basename(directory))
    // The second copy would write over the first
    const twice = names.find((name, index) => names.indexOf(name) !== index)
    if (twice) throw new Error(`two directories have the name ${twice}`)
    const app = copyApp()
    let isReady = false
    try {
        for (const directory of directories) copyPackage(app, directory)
        addPage(app)
        isReady = true
        return app
    } finally {
        if (!isReady) app.remove()
    }
}

function copyPackage(app: ScratchApp, directory: string) {
    const copy = join(app.dir, 'packages', basename(directory))
    const isKept = (path: string) => {
        const inPackage = relative(directory, path)
        return !NOT_COPIED.has(inPackage) && !GENERATED.has(inPackage)
    }
    cpSync(directory, copy, { recursive: true, filter: isKept })
    // Its `tsconfig.json` extends this generated file
    writeFileSync(join(copy, 'tsconfig.ferrobase.json'), '{}')
}

function copyApp(): ScratchApp {
    const scratch = mkdtempSync(join(tmpdir(), 'tinycld-scratch-app-'))
    const app = join(scratch, 'app')
    const paths = [
        'package.json',
        // Without it, `@tinycld/core/...` finds the files of the app itself, through `node_modules`
        'tsconfig.json',
        // The fields of `users` that the app adds: `ferrobase-fields.ts` of core has them, and the build compares it
        'users.ts',
        'migrations',
        // The texts of the mails of the server, and the files that the web serves as they are
        'mail',
        'public',
        'packages/core',
    ]
    for (const path of paths) {
        cpSync(join(root, path), join(app, path), { recursive: true })
    }
    symlinkSync(join(root, 'node_modules'), join(app, 'node_modules'))
    // `@ferrobase/client` is `link:../ferrobase/client`
    symlinkSync(resolve(root, '../ferrobase'), join(scratch, 'ferrobase'))

    function run(command: string[], env: Record<string, string> = {}) {
        const { status, stdout, stderr } = spawnSync(binary, [...command, '--app', app], {
            encoding: 'utf8',
            env: { ...process.env, FERROBASE_HTTP_PUBLIC_URL: 'http://127.0.0.1', ...env },
        })
        if (status !== 0) throw new Error(`ferrobase ${command.join(' ')}\n${stdout}\n${stderr}`)
        return stderr
    }

    function seed(name: string, env?: Record<string, string>) {
        const data = join(scratch, 'data', name)
        mkdirSync(dirname(data), { recursive: true })
        return run(['seed', '--env', 'test', '--data', data], env)
    }

    const remove = () => rmSync(scratch, { recursive: true, force: true })
    return { dir: app, binary, run, seed, remove }
}

/** A build and a server also build the web part of the app. The copy has none, and `uniwind` asks for a style sheet. */
export function addPage(app: ScratchApp): void {
    const packageFile = join(app.dir, 'package.json')
    const { dependencies, ...rest } = JSON.parse(readFileSync(packageFile, 'utf8'))
    delete dependencies.uniwind
    writeFileSync(packageFile, JSON.stringify({ ...rest, dependencies }))
    mkdirSync(join(app.dir, 'app'))
    writeFileSync(join(app.dir, 'app/index.tsx'), 'export default () => null\n')
}

/** For a test that makes a state of core with raw SQL. The code of core has no raw SQL, so its manifest does not ask. */
export function allowSql(app: ScratchApp): void {
    const file = join(app.dir, 'packages/core/manifest.ts')
    const manifest = readFileSync(file, 'utf8')
    const start = 'capabilities: { '
    if (!manifest.includes(start)) throw new Error(`${file} has no '${start}'`)
    writeFileSync(file, manifest.replace(start, `${start}sql: true, `))
}

/**
 * Changes a file of core in the copy of the app, by its path in `packages/core/server/internal`. Each text to change must
 * be there one time.
 */
export function changeCore(
    app: ScratchApp,
    path: string,
    changes: readonly (readonly [string, string])[]
): void {
    const file = join(app.dir, 'packages/core/server/internal', path)
    let text = readFileSync(file, 'utf8')
    for (const [from, to] of changes) {
        if (text.split(from).length !== 2) throw new Error(`${file} does not have one '${from}'`)
        text = text.replace(from, () => to)
    }
    writeFileSync(file, text)
}

const CLOCK = `
let time = 0
export const now = () => time
export const pass = (ms = 0) => {
    time += ms
}
`

/** The import of the clock of `setOffboardClock` into a file of core in the copy. */
export const importClock = (name: 'now' | 'pass') =>
    `import { ${name} } from '@tinycld/core/server/internal/offboard/clock'\n`

/**
 * Gives the time limit of `offboard/deadline.ts` a clock that moves only when code of the test calls `pass`. So a busy
 * machine changes nothing, and with no such call the time never ends. `more` is code for the module of the clock.
 *
 * The clock is only in the copy of the app: the product has no clock that somebody can set, and `deadline.ts` reads
 * `Date.now()` there. A hook and the hooks of its writes run in one runtime, so they share the state of this module.
 */
export function setOffboardClock(app: ScratchApp, more = ''): void {
    const clock = join(app.dir, 'packages/core/server/internal/offboard/clock.ts')
    writeFileSync(clock, `${more}${CLOCK}`)
    const imports = "import { type OffboardContext, reject } from 'ferrobase:server'\n"
    changeCore(app, 'offboard/deadline.ts', [
        [imports, `${imports}${importClock('now')}`],
        ['const end = Date.now() + TIME\n', 'const end = now() + TIME\n'],
        ['end - Date.now())', 'end - now())'],
    ])
}

/**
 * For a test that has a rule that is due and must not run, or that moves the clock in many steps. The job of this schedule
 * runs each due rule. A move of the clock past a full minute starts it.
 */
export function removeSchedules(app: ScratchApp): void {
    const file = join(app.dir, 'packages/core/server/internal/automation/engine.ts')
    const text = readFileSync(file, 'utf8')
    const line = /^cron\.schedule\(SCHEDULES_JOB, .*\n/m
    if (!line.test(text)) throw new Error(`${file} has no schedule for each minute`)
    writeFileSync(file, text.replace(line, ''))
}
