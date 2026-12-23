// Proves that a feature can import each text of a list: the real tools build a temporary route that imports them all.
//   node scripts/prove-imports.mjs [--web | --testing] <file or directory>
// A file has one import text on each line, with an old text after it at times, and `#` starts a comment line. Of a
// directory it reads each `.txt` file. Exit 0: each text builds for the types, the web, iOS and Android. With `--web`,
// only for the types and the web: `pnpm run check` does this for packages/core/exports/.
// With `--testing`, for the files that only Node loads (configs and spec helpers): the types, and the tool of each text.
import './node-version.mjs'
import { spawn } from 'node:child_process'
import { globSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pinProblem } from './get-ferrobase.mjs'

const FERROBASE = '../ferrobase/ferrobase'
const ROUTE = 'app/import-proof.tsx'
// The same names are in .gitignore and biome.json
const TEMPORARY = [
    ROUTE,
    'import-proof-*.vitest.config.ts',
    'import-proof-*.playwright.config.ts',
    'tests/e2e/import-proof-*.spec.ts',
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
    const imports = texts.map((text, index) => `import * as m${index} from '${text}'`)
    const names = texts.map((_, index) => `m${index}`).join(', ')
    return [
        ...imports,
        'export default function ImportProof() {',
        `    return [${names}].map(module => Object.keys(module).join()).join()`,
        '}',
        '',
    ].join('\n')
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
    const named = new Set(
        errors.filter(({ file }) => file?.endsWith(ROUTE)).map(({ line }) => texts[line - 1])
    )
    named.delete(undefined)
    if (named.size > 0) {
        for (const { file, message } of errors) if (file?.endsWith(ROUTE)) report(message)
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
        writeFileSync(join(appDir, file), source)
    }
    const run = (command, args) =>
        new Promise((done, fail) => {
            if (stoppedBy) return fail(new Error(`stopped by ${stoppedBy}`))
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
        for (const file of files) rmSync(join(appDir, file), { force: true })
        for (const signal of signals) process.off(signal, stop)
    }
}

const TSC = 'node_modules/.bin/tsc'

/** With the mode `web`, no native build. */
export async function proveApp(texts, outDir, { write, run }, mode) {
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
    const webBuild = ['build', '--app', '.', '--out', join(outDir, 'web'), '--json']
    const ferrobase = args => async () => {
        const result = await run(FERROBASE, args)
        return result.ok ? [] : buildErrors(result)
    }
    const web = [
        ['tsc --noEmit', () => typeErrors(run)],
        ['ferrobase build', ferrobase(webBuild)],
    ]
    const native = [
        ['ferrobase build-native ios', ferrobase(nativeBuild('ios'))],
        ['ferrobase build-native android', ferrobase(nativeBuild('android'))],
    ]
    let isProven = true
    for (const [name, errorsOf] of mode === 'web' ? web : [...web, ...native]) {
        const build = async built => {
            write(ROUTE, routeSource(built))
            return errorsOf()
        }
        const proven = await provenTexts(texts, build, message => console.log(message))
        console.log(`${name}: ${proven.length} of ${texts.length}`)
        if (proven.length !== texts.length) isProven = false
    }
    return isProven
}

async function typeErrors(run) {
    const result = await run(TSC, ['--noEmit'])
    if (result.ok) return []
    const errors = tscErrors(result.stdout)
    return errors.length > 0
        ? errors
        : [{ message: `${result.stdout}${result.stderr}${result.end}` }]
}

async function proveTesting(texts, { write, run }) {
    const proofs = texts.map(testingProof)
    for (const { file, source } of proofs) write(file, source)
    const errors = await typeErrors(run)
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

async function main() {
    const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
    const { file, mode } = parseArguments(process.argv.slice(2))
    const texts = textsOf(contentOf(file))
    const problem = pinProblem(appDir)
    if (problem) throw new Error(problem)

    const outDir = mkdtempSync(join(tmpdir(), 'tinycld-import-proof-'))
    try {
        const isProven = await withTemporaryFiles(appDir, tools =>
            mode === 'testing' ? proveTesting(texts, tools) : proveApp(texts, outDir, tools, mode)
        )
        if (!isProven) process.exitCode = 1
    } finally {
        rmSync(outDir, { recursive: true, force: true })
    }
}

if (import.meta.main) {
    try {
        await main()
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
