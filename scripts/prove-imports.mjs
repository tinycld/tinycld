// Proves that a feature can import each text of a list: the real tools build temporary files that import them all.
//   node scripts/prove-imports.mjs [--web | --testing] <file or directory>
// A file has one import text on each line, with an old text after it at times, and `#` starts a comment line. Of a
// directory it reads each `.txt` file. Exit 0: each text builds for the types and on its side. A text of `client/` is in
// a route, for the web, iOS and Android. A text of `server/` is in the server code of core, in a copy of the app: the
// app refuses it. A text of `shared/` is in both. With `--web`, no iOS and no Android: `pnpm run check` does this for
// packages/core/exports/.
// With `--testing`, for the files that only Node loads (configs and spec helpers): the types, and the tool of each text.
import './node-version.mjs'
import { spawn } from 'node:child_process'
import {
    appendFileSync,
    globSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { addPage, makeScratchApp } from '../packages/core/server/internal/scratch-app.ts'
import { buildEditorPages } from './build-editor-page.mjs'
import { assertHolderLives, stopIfSignalled, unlessStopped, withLock } from './clone-lock.mjs'
import { linksProblem } from './fixture-links.mjs'
import { pinProblem } from './get-ferrobase.mjs'

const FERROBASE = '../ferrobase/ferrobase'
const ROUTE = 'app/import-proof.tsx'
// Only in the copy of the app
const SERVER_FILE = 'packages/core/server/import-proof.ts'
const SERVER_TEXT = /^@tinycld\/core\/server\//
const SHARED_TEXT = /^@tinycld\/core\/shared\//
// The same names are in .gitignore and biome.json
const TEMPORARY = [
    ROUTE,
    'import-proof-*.vitest.config.ts',
    'import-proof-*.playwright.config.ts',
    'tests/e2e/import-proof-*.spec.ts',
    'packages/core/server/import-proof-*.test.ts',
]
const USAGE = 'Usage: node scripts/prove-imports.mjs [--web | --testing] <file or directory>'
const TSC_ERROR = /^(\S[^(]*)\((\d+),\d+\): error /

export function parseArguments(args) {
    const files = args.filter(arg => !arg.startsWith('-'))
    const options = args.filter(arg => arg.startsWith('-'))
    const [option = '--all'] = options
    const isKnown = option === '--web' || option === '--testing' || options.length === 0
    if (files.length !== 1 || options.length > 1 || !isKnown) throw new Error(USAGE)
    return { file: files[0], mode: option.slice(2) }
}

export function textsOf(content) {
    const texts = content
        .split('\n')
        .map(line => line.trim().split(/\s+/)[0])
        .filter(text => text !== '' && !text.startsWith('#'))
    if (texts.length === 0) throw new Error('The file has no import text.')
    // Each text goes into the source of a module
    const wrong = texts.filter(text => !/^[\w@./~-]+$/.test(text))
    if (wrong.length > 0) throw new Error(`Not an import text: ${wrong.join(', ')}`)
    // The proof builds a route of the shell, which may import these. A feature may not
    const internal = texts.filter(text => text.includes('/internal/'))
    if (internal.length > 0) throw new Error(`Internal, not for a feature: ${internal.join(', ')}`)
    return [...new Set(texts)]
}

function contentOf(path) {
    if (!statSync(path).isDirectory()) return readFileSync(path, 'utf8')
    const lists = globSync('*.txt', { cwd: path }).sort()
    return lists.map(list => readFileSync(join(path, list), 'utf8')).join('\n')
}

/** The import of text `n` is on line `n`, so the line of an error names the text. */
export function routeSource(texts) {
    return sourceOf(texts, names => [
        'export default function ImportProof() {',
        `    return [${names}].map(module => Object.keys(module).join()).join()`,
        '}',
    ])
}

/** As `routeSource`. The assignment keeps the modules in the bundle. */
function serverSource(texts) {
    return sourceOf(texts, names => [`globalThis.importProof = [${names}]`])
}

function sourceOf(texts, linesOf) {
    const imports = texts.map((text, index) => `import * as m${index} from '${text}'`)
    const names = texts.map((_, index) => `m${index}`).join(', ')
    return [...imports, ...linesOf(names), ''].join('\n')
}

/** A copy of the app with one page and the server code of core, which imports `SERVER_FILE`. */
function makeServerApp() {
    const app = makeScratchApp({})
    addPage(app)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './import-proof'\n")
    return app
}

/** The temporary file of one text of the area `testing`, and the command that loads it in the tool that uses it. */
export function testingProof(text, index) {
    const name = text.split('/').at(-1)
    const config = `import * as proof from '${text}'\nexport default proof.default\n`
    if (name === 'vitest-config') {
        const file = `import-proof-${index}.vitest.config.ts`
        return { text, file, source: config, command: ['vitest', 'list', '--config', file] }
    }
    if (name === 'playwright-config') {
        const file = `import-proof-${index}.playwright.config.ts`
        const command = ['playwright', 'test', '--list', '--config', file]
        return { text, file, source: config, command }
    }
    // It imports Vitest, so it loads in a server test, at a path that the config of Vitest runs. With no test found,
    // Vitest passes by the config: the option refuses this
    if (name === 'server-test-helpers') {
        const file = `packages/core/server/import-proof-${index}.test.ts`
        const source = [
            `import * as proof from '${text}'`,
            "import { test } from 'vitest'",
            "test('import', () => void Object.keys(proof))",
            '',
        ].join('\n')
        const command = ['vitest', 'run', '--passWithNoTests=false', file]
        return { text, file, source, command }
    }
    const file = `tests/e2e/import-proof-${index}.spec.ts`
    const source = [
        "import { test } from '@playwright/test'",
        `import * as proof from '${text}'`,
        "test('import', () => void Object.keys(proof))",
        '',
    ].join('\n')
    return { text, file, source, command: ['playwright', 'test', '--list', file] }
}

export function tscErrors(output) {
    return output.split('\n').flatMap(line => {
        const match = TSC_ERROR.exec(line)
        return match ? [{ file: match[1], line: Number(match[2]), message: line }] : []
    })
}

/** The errors of a failed `ferrobase build --json` or `build-native --json`. */
export function buildErrors({ stdout, stderr, end }) {
    let result
    try {
        result = JSON.parse(stdout)
    } catch {
        return [{ message: [stdout, stderr, end].filter(Boolean).join('\n').trim() }]
    }
    const errors = result.errors?.length > 0 ? result.errors : [result.error]
    return errors.map(error => ({
        file: error?.file,
        line: error?.line,
        message: placed(error, end),
    }))
}

function placed(error, end) {
    if (!error) return end
    const place = error.file ? `${error.file}:${error.line ?? 0}: ` : ''
    return `${place}${error.message}`
}

/**
 * The texts that build. `build(texts)` gives the errors of one build of a route with these texts. A build names at most
 * 20 errors, and an error inside a file names no text, so a failed build runs again: with no named text, or in halves.
 */
export async function provenTexts(texts, build, report) {
    if (texts.length === 0) return []
    const errors = await build(texts)
    if (errors.length === 0) return texts
    const ofProof = errors.filter(
        ({ file }) => file?.endsWith(ROUTE) || file?.endsWith(SERVER_FILE)
    )
    const named = new Set(ofProof.map(({ line }) => texts[line - 1]))
    named.delete(undefined)
    if (named.size > 0) {
        for (const { message } of ofProof) report(message)
        const rest = texts.filter(text => !named.has(text))
        return provenTexts(rest, build, report)
    }
    if (texts.length === 1) {
        for (const { message } of errors) report(`${texts[0]}: ${message}`)
        return []
    }
    const middle = Math.ceil(texts.length / 2)
    return [
        ...(await provenTexts(texts.slice(0, middle), build, report)),
        ...(await provenTexts(texts.slice(middle), build, report)),
    ]
}

/**
 * Runs `prove` with the means to write files and to run commands. It removes the files at the end, also after a
 * failure and after a signal. A signal to this process only must also end the command that runs.
 */
export async function withTemporaryFiles(appDir, prove) {
    // Git ignores them, so nothing else shows one that a killed run left
    for (const file of globSync(TEMPORARY, { cwd: appDir })) rmSync(join(appDir, file))
    const files = new Set()
    let child
    let stoppedBy
    const stop = signal => {
        stoppedBy = signal
        child?.kill(signal)
    }
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
    for (const signal of signals) process.on(signal, stop)

    const write = (file, source) => {
        files.add(file)
        writeFileSync(resolve(appDir, file), source)
    }
    const run = (command, args) =>
        new Promise((done, fail) => {
            if (stoppedBy) return fail(new Error(`stopped by ${stoppedBy}`))
            // Each tool is a build of minutes: none starts when the holder of the lock is gone
            assertHolderLives()
            let stdout = ''
            let stderr = ''
            child = spawn(command, args, { cwd: appDir, env: { ...process.env, RUST_LOG: 'warn' } })
            child.stdout.setEncoding('utf8').on('data', text => {
                stdout += text
            })
            child.stderr.setEncoding('utf8').on('data', text => {
                stderr += text
            })
            child.on('error', fail)
            child.on('close', (status, signal) => {
                if (stoppedBy) return fail(new Error(`stopped by ${stoppedBy}`))
                const end = signal ? `stopped by signal ${signal}` : `exit code ${status}`
                done({ ok: status === 0, stdout, stderr, end: `${command}: ${end}` })
            })
        })
    try {
        return await prove({ write, run })
    } finally {
        for (const file of files) rmSync(resolve(appDir, file), { force: true })
        for (const signal of signals) process.off(signal, stop)
    }
}

const TSC = 'node_modules/.bin/tsc'

/** `serverApp` is the copy for the texts of the server. With the mode `web`, no native build. */
export async function proveApp(texts, { outDir, serverApp }, { write, run }, mode) {
    const nativeBuild = platform => [
        'build-native',
        '--app',
        '.',
        '--platform',
        platform,
        '--out',
        join(outDir, platform),
        '--plain-js',
        '--json',
    ]
    const build = (app, out) => ['build', '--app', app, '--out', join(outDir, out), '--json']
    const ferrobase = args => async () => {
        const result = await run(FERROBASE, args)
        return result.ok ? [] : buildErrors(result)
    }
    const inRoute = built => write(ROUTE, routeSource(built))
    const inServer = built => write(join(serverApp, SERVER_FILE), serverSource(built))
    const ofClient = texts.filter(text => !SERVER_TEXT.test(text))
    const ofServer = texts.filter(text => SERVER_TEXT.test(text) || SHARED_TEXT.test(text))
    const web = [
        ['tsc --noEmit', texts, inRoute, importCheck(run, inRoute)],
        ['ferrobase build', ofClient, inRoute, ferrobase(build('.', 'web'))],
        ['ferrobase build, server code', ofServer, inServer, ferrobase(build(serverApp, 'server'))],
    ]
    const native = ['ios', 'android'].map(platform => [
        `ferrobase build-native ${platform}`,
        ofClient,
        inRoute,
        ferrobase(nativeBuild(platform)),
    ])
    let isProven = true
    for (const [name, all, writeFile, errorsOf] of mode === 'web' ? web : [...web, ...native]) {
        const errorsWith = async built => {
            writeFile(built)
            return errorsOf()
        }
        const proven = await provenTexts(all, errorsWith, message => console.log(message))
        console.log(`${name}: ${proven.length} of ${all.length}`)
        if (proven.length !== all.length) isProven = false
    }
    return isProven
}

/**
 * Gives the check of one proof: the type errors of the imports in the route. An error in another file can be of an import too: the import can be the
 * only one that reaches a source file of a dependency. But the type check reads each file of the app also with no import,
 * so an error of the app is there with each list of texts, and a search for its text would run the check again for each
 * half. A check of a route with no import shows the difference, and one is sufficient for all lists of texts.
 */
function importCheck(run, inRoute) {
    let isAppCorrect = false
    return async () => {
        const { errors } = await checkTypes(run)
        if (isAppCorrect || errors.every(({ file }) => file === ROUTE)) return errors
        inRoute([])
        const ofApp = await checkTypes(run)
        if (ofApp.errors.length > 0) {
            throw new Error(
                `tsc has an error that is not an error of an import. Correct it first:\n${ofApp.output}`
            )
        }
        isAppCorrect = true
        return errors
    }
}

async function checkTypes(run) {
    const { ok, stdout, stderr, end } = await run(TSC, ['--noEmit'])
    if (ok) return { errors: [] }
    const output = `${stdout}${stderr}${end}`
    const errors = tscErrors(stdout)
    return { errors: errors.length > 0 ? errors : [{ message: output }], output }
}

async function proveTesting(texts, { write, run }) {
    const proofs = texts.map(testingProof)
    for (const { file, source } of proofs) write(file, source)
    const { errors } = await checkTypes(run)
    for (const { message } of errors) console.log(message)
    const failed = new Set(errors.map(({ file }) => file))
    const typed = proofs.filter(({ file }) => !failed.has(file)).length
    console.log(`tsc --noEmit: ${typed} of ${texts.length}`)

    let loaded = 0
    for (const { text, command } of proofs) {
        const [tool, ...args] = command
        const result = await run(join('node_modules/.bin', tool), args)
        if (result.ok) loaded += 1
        else console.log(`${text}: ${result.stdout}${result.stderr}${result.end}`)
    }
    console.log(`load in the tool: ${loaded} of ${texts.length}`)
    return errors.length === 0 && loaded === texts.length
}

// The parts of a proof, which the test of the signals replaces
const PHASES = {
    // Its builds are of the app, and must not hold a fixture package
    problemOf: appDir => linksProblem(appDir) ?? pinProblem(appDir),
    buildPages: buildEditorPages,
    makeServerApp,
    proof: (appDir, texts, dirs, mode) =>
        withTemporaryFiles(appDir, tools =>
            mode === 'testing' ? proveTesting(texts, tools) : proveApp(texts, dirs, tools, mode)
        ),
}

/** Holds the lock of the clone for the whole proof: its builds are of the app, with the packages of packages/. */
export function main(
    args,
    appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..'),
    phases = PHASES
) {
    const { file, mode } = parseArguments(args)
    const texts = textsOf(contentOf(file))
    return withLock(appDir, stopped => prove({ appDir, texts, mode, phases, stopped }))
}

// A signal, or the end of the `check` that started it, stops the proof at each part: none starts after it
async function prove({ appDir, texts, mode, phases, stopped }) {
    const problem = phases.problemOf(appDir)
    if (problem) throw new Error(problem)
    await unlessStopped(stopped, phases.buildPages(appDir))
    await stopIfSignalled(stopped)

    const outDir = mkdtempSync(join(tmpdir(), 'tinycld-import-proof-'))
    let serverApp
    try {
        serverApp = mode === 'testing' ? undefined : phases.makeServerApp()
        await stopIfSignalled(stopped)
        const dirs = { outDir, serverApp: serverApp?.dir }
        const isProven = await phases.proof(appDir, texts, dirs, mode)
        if (!isProven) process.exitCode = 1
    } finally {
        serverApp?.remove()
        rmSync(outDir, { recursive: true, force: true })
    }
}

if (import.meta.main) {
    try {
        await main(process.argv.slice(2))
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
