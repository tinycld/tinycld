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
import { join, matchesGlob } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { LOCK_FILE, takeLock } from './clone-lock.mjs'
import {
    buildErrors,
    main,
    parseArguments,
    proveApp,
    provenTexts,
    routeSource,
    testingProof,
    textsOf,
    tscErrors,
    withTemporaryFiles,
} from './prove-imports.mjs'
import { tempApp } from './temp-app.mjs'

function textsFile(app) {
    const file = join(app, 'texts.txt')
    writeFileSync(file, '@tinycld/core/client/lib/errors\n')
    return file
}

test('a proof is refused while another run holds the clone', async t => {
    const app = tempApp(t)
    const release = takeLock(app)
    await assert.rejects(main([textsFile(app)], app), /holds packages\//)
    release()
})

/** A script that runs `main` with phases that say where they are. `waits` says what the phase named `at` does. */
function proofSource(app, at) {
    const go = JSON.stringify(join(app, 'go'))
    return `import { existsSync, stat } from 'node:fs'
import { main } from ${JSON.stringify(import.meta.resolve('./prove-imports.mjs'))}
const at = ${JSON.stringify(at)}
const forever = () => new Promise(() => setInterval(() => {}, 1000))
const isGo = () => new Promise(done => {
    const timer = setInterval(() => {
        if (!existsSync(${go})) return
        clearInterval(timer)
        done()
    }, 20)
})
const phases = {
    problemOf: () => undefined,
    async buildPages() {
        // Ends in a callback of I/O, as the real build does: the signals of that turn are read by then
        await new Promise(done => stat('.', done))
        console.log('page')
        if (at === 'page') await forever()
        if (at === 'orphan') await isGo()
    },
    makeServerApp() {
        console.log('server')
        // As a \`spawnSync\`: the process does nothing else until the parent of the test has sent its signal
        while (at === 'server' && !existsSync(${go})) {}
        return { dir: '', remove: () => console.log('removed') }
    },
    proof: () => console.log('proof'),
}
try {
    await main([${JSON.stringify(textsFile(app))}], ${JSON.stringify(app)}, phases)
} catch (error) {
    console.log(error.message)
}`
}

const linesOf = (child, seen, onLine) =>
    createInterface({ input: child.stdout }).on('line', line => {
        seen.push(line)
        onLine(line)
    })

// Sends a signal when the phase named `at` says that it runs
async function signalledProof(t, at) {
    const app = tempApp(t)
    const child = spawn(process.execPath, ['--input-type=module', '--eval', proofSource(app, at)], {
        stdio: ['ignore', 'pipe', 'inherit'],
    })
    const seen = []
    linesOf(child, seen, line => {
        if (line !== at) return
        child.kill('SIGTERM')
        writeFileSync(join(app, 'go'), '')
    })
    const signal = await new Promise(done => child.once('close', (_code, end) => done(end)))
    return { signal, seen, isLocked: existsSync(join(app, LOCK_FILE)) }
}

test('a signal during the build of the editor page stops the proof at once', async t => {
    const result = await signalledProof(t, 'page')
    assert.deepEqual(result, { signal: 'SIGTERM', seen: ['page'], isLocked: false })
})

test('a signal during the copy of the app removes the copy, and runs no proof', async t => {
    const result = await signalledProof(t, 'server')
    const seen = ['page', 'server', 'removed']
    assert.deepEqual(result, { signal: 'SIGTERM', seen, isLocked: false })
})

test('a proof whose holder was killed starts no further part', async t => {
    const app = tempApp(t)
    // As `check`: it holds the lock, and passes the hold to the proof
    const holder = `import { spawn } from 'node:child_process'
import { holdOf, takeLock } from ${JSON.stringify(import.meta.resolve('./clone-lock.mjs'))}
takeLock(${JSON.stringify(app)})
spawn(process.execPath, ['--input-type=module', '--eval', ${JSON.stringify(proofSource(app, 'orphan'))}], {
    stdio: 'inherit',
    env: { ...process.env, ...holdOf(process.pid) },
})`
    const child = spawn(process.execPath, ['--input-type=module', '--eval', holder], {
        stdio: ['ignore', 'pipe', 'inherit'],
    })
    const seen = []
    const lines = linesOf(child, seen, line => {
        if (line !== 'page') return
        child.once('exit', () => writeFileSync(join(app, 'go'), ''))
        child.kill('SIGKILL')
    })
    // The proof writes to the pipe of its holder, which closes when both are gone
    await new Promise(done => lines.once('close', done))
    assert.equal(seen.length, 2, seen.join('\n'))
    assert.match(seen[1], /process \d+, which held the lock for this run, is gone/)
})

test('a proof is refused while a fixture package is linked, and lets go of the clone', async t => {
    const app = tempApp(t, { isLinked: true })
    await assert.rejects(main([textsFile(app)], app), /packages\/notestub is a link to a fixture/)
    assert.ok(!existsSync(join(app, LOCK_FILE)))
})

const ROUTE = 'app/import-proof.tsx'

function scratchApp(t) {
    const dir = mkdtempSync(join(tmpdir(), 'tinycld-prove-test-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    mkdirSync(join(dir, 'app'))
    return dir
}

test('the arguments are one file, and one mode', () => {
    assert.deepEqual(parseArguments(['a.txt']), { file: 'a.txt', mode: 'all' })
    assert.deepEqual(parseArguments(['--testing', 'a.txt']), { file: 'a.txt', mode: 'testing' })
    assert.deepEqual(parseArguments(['a.txt', '--testing']), { file: 'a.txt', mode: 'testing' })
    assert.deepEqual(parseArguments(['--web', 'a.txt']), { file: 'a.txt', mode: 'web' })
    const wrong = [
        [],
        ['--testing'],
        ['--web'],
        ['a.txt', 'b.txt'],
        ['--test', 'a.txt'],
        ['--web', '--testing', 'a.txt'],
        ['--help'],
    ]
    for (const args of wrong) assert.throws(() => parseArguments(args), /^Error: Usage/)
})

const CLIENT = '@tinycld/core/client/lib/a'
const SHARED = '@tinycld/core/shared/lib/b'
const SERVER = '@tinycld/core/server/fruit/c'

/** Each command of a proof, with the texts of the file that it builds. `commands` gets each one with all its arguments. */
async function buildsOf(texts, mode, commands = []) {
    const files = new Map()
    const builds = []
    const isPlatform = arg => arg === 'ios' || arg === 'android'
    const write = (file, source) => files.set(file, source)
    const run = async (command, args) => {
        const app = args.includes('--app') ? args[args.indexOf('--app') + 1] : '.'
        const file = app === '.' ? ROUTE : join(app, 'packages/core/server/import-proof.ts')
        const built = [...files.get(file).matchAll(/ from '([^']+)'/g)].map(([, text]) => text)
        const name = [command.split('/').at(-1), args[0], ...args.filter(isPlatform)].join(' ')
        builds.push([app === '.' ? name : `${name}, server code`, built])
        commands.push([command, ...args])
        return { ok: true }
    }
    const dirs = { outDir: 'out', serverApp: '/copy' }
    assert.equal(await proveApp(texts, dirs, { write, run }, mode), true)
    return builds
}

test('--web makes no native build', async () => {
    const commandsOf = async mode => (await buildsOf([CLIENT, SHARED], mode)).map(([name]) => name)
    const web = ['tsc --noEmit', 'ferrobase build', 'ferrobase build, server code']
    assert.deepEqual(await commandsOf('web'), web)
    assert.deepEqual(await commandsOf('all'), [
        ...web,
        'ferrobase build-native ios',
        'ferrobase build-native android',
    ])
})

// In the CI, `import-proof` has no option, and it is there in place of the step of `check` with `--web`
test('a proof with no option starts with the same commands as one with --web', async () => {
    const texts = [CLIENT, SERVER, SHARED]
    const ofWeb = []
    const ofAll = []
    const web = await buildsOf(texts, 'web', ofWeb)
    const all = await buildsOf(texts, 'all', ofAll)
    assert.equal(ofWeb.length, 3)
    assert.deepEqual(ofAll.slice(0, ofWeb.length), ofWeb)
    assert.deepEqual(all.slice(0, web.length), web)
})

test('each text is built on the side that imports it', async () => {
    assert.deepEqual(await buildsOf([CLIENT, SERVER, SHARED], 'all'), [
        ['tsc --noEmit', [CLIENT, SERVER, SHARED]],
        ['ferrobase build', [CLIENT, SHARED]],
        ['ferrobase build, server code', [SERVER, SHARED]],
        ['ferrobase build-native ios', [CLIENT, SHARED]],
        ['ferrobase build-native android', [CLIENT, SHARED]],
    ])
})

test('an error in the server file names its text', async () => {
    const reports = []
    const build = async texts =>
        texts.includes('bad')
            ? [
                  {
                      file: 'packages/core/server/import-proof.ts',
                      line: texts.indexOf('bad') + 1,
                      message: 'bad is missing',
                  },
              ]
            : []
    assert.deepEqual(await provenTexts(['a', 'bad'], build, text => reports.push(text)), ['a'])
    assert.deepEqual(reports, ['bad is missing'])
})

test('each line of the file is one text, one time, or a comment', () => {
    assert.deepEqual(textsOf('# x\n@x/a\n\n  @x/b/c-d \n@x/a\n'), ['@x/a', '@x/b/c-d'])
    assert.deepEqual(textsOf('@x/a  @x/old-a\n'), ['@x/a'])
    assert.throws(() => textsOf('# x\n'), /no import text/)
    assert.throws(() => textsOf("@x/a'\n@x/b"), /Not an import text: @x\/a'/)
})

test('an internal path is refused, because the route of the proof is in the shell', () => {
    const texts = '@x/core/client/lib/a\n@x/core/client/internal/lib/b\n'
    assert.throws(() => textsOf(texts), /Internal, .*: @x\/core\/client\/internal\/lib\/b$/)
})

test('the line of an import in the route is the number of its text', () => {
    const lines = routeSource(['@x/a', '@x/b']).split('\n')
    assert.equal(lines[0], "import * as m0 from '@x/a'")
    assert.equal(lines[1], "import * as m1 from '@x/b'")
    assert.match(lines[3], /\[m0, m1\]/)
})

test('a config loads in its own tool, and each other text of the area testing in a spec', () => {
    const commandOf = text => testingProof(text, 0).command.join(' ')
    assert.equal(
        commandOf('@x/vitest-config'),
        'vitest list --config import-proof-0.vitest.config.ts'
    )
    assert.equal(
        commandOf('@x/playwright-config'),
        'playwright test --list --config import-proof-0.playwright.config.ts'
    )
    assert.equal(commandOf('@x/helpers'), 'playwright test --list tests/e2e/import-proof-0.spec.ts')
    // It imports Vitest, which a spec of Playwright cannot load
    assert.equal(
        commandOf('@x/server-test-helpers'),
        'vitest run --passWithNoTests=false packages/core/server/import-proof-0.test.ts'
    )
})

test('the errors of tsc have a file and a line', () => {
    const output = `${ROUTE}(2,21): error TS2307: Cannot find module\n  more text\n`
    assert.deepEqual(tscErrors(output), [
        { file: ROUTE, line: 2, message: `${ROUTE}(2,21): error TS2307: Cannot find module` },
    ])
})

test('a failed build gives each error of its JSON, or its text when there is no JSON', () => {
    const first = { code: 'x', message: 'no file', file: ROUTE, line: 3 }
    const second = { code: 'x', message: 'no name' }
    const stdout = JSON.stringify({ error: first, errors: [first, second] })
    assert.deepEqual(buildErrors({ stdout, stderr: '', end: 'exit code 1' }), [
        { file: ROUTE, line: 3, message: `${ROUTE}:3: no file` },
        { file: undefined, line: undefined, message: 'no name' },
    ])
    const only = JSON.stringify({ error: second })
    assert.equal(buildErrors({ stdout: only, stderr: '', end: '' })[0].message, 'no name')
    const crash = buildErrors({ stdout: '', stderr: 'panic', end: 'stopped by signal SIGABRT' })
    assert.deepEqual(crash, [{ message: 'panic\nstopped by signal SIGABRT' }])
})

test('a text that an error names is not proven, and the build runs again without it', async () => {
    const reports = []
    const build = async texts => {
        const index = texts.indexOf('bad')
        return index === -1 ? [] : [{ file: ROUTE, line: index + 1, message: 'bad is missing' }]
    }
    const proven = await provenTexts(['a', 'bad', 'c'], build, text => reports.push(text))
    assert.deepEqual(proven, ['a', 'c'])
    assert.deepEqual(reports, ['bad is missing'])
})

test('an error inside a file is of the texts that reach it', async () => {
    const reports = []
    const build = async texts =>
        texts.some(text => text.startsWith('bad'))
            ? [{ file: 'deep.ts', line: 1, message: 'e' }]
            : []
    const texts = ['a', 'bad1', 'c', 'd', 'bad2']
    const proven = await provenTexts(texts, build, text => reports.push(text))
    assert.deepEqual(proven, ['a', 'c', 'd'])
    assert.deepEqual(reports, ['bad1: e', 'bad2: e'])
})

/** Runs the proof of `texts` while the type check gives `outputOf(texts of the route)`, and counts its runs. */
async function typeCheck(texts, outputOf) {
    let built
    let checks = 0
    const write = (_file, source) => {
        built = [...source.matchAll(/ from '([^']+)'/g)].map(([, text]) => text)
    }
    const run = async command => {
        if (!command.endsWith('/tsc')) return { ok: true }
        checks += 1
        const stdout = outputOf(built)
        return { ok: stdout === '', stdout, stderr: '', end: 'tsc: exit code 2' }
    }
    const dirs = { outDir: 'out', serverApp: '/copy' }
    const proof = proveApp(texts, dirs, { write, run }, 'web')
    const result = await proof.catch(error => error.message)
    return { result, checks }
}

test('a type error that is there with no import stops the proof, with the output of tsc', async () => {
    const texts = ['a', 'b', 'c', 'd'].map(name => `@tinycld/core/client/lib/${name}`)
    const others = [
        'packages/core/client/lib/x.ts(3,7): error TS2322: Not assignable\n',
        // An error of the config has no file, and tsc then checks no file
        "error TS5023: Unknown compiler option 'x'.\n",
    ]
    const ofImport = `${ROUTE}(2,21): error TS2307: Cannot find module\n`
    for (const output of others) {
        const { result, checks } = await typeCheck(texts, built =>
            built.length > 0 && output.includes('(') ? ofImport + output : output
        )
        // One with the imports and one without: no search in halves
        assert.equal(checks, 2)
        assert.match(result, /not an error of an import/)
        assert.ok(result.includes(output.trim()), result)
    }
})

test('a type error of an import does not stop the proof of the others', async t => {
    t.mock.method(console, 'log', () => {})
    const [good, bad] = [`${CLIENT}-good`, `${CLIENT}-bad`]
    const { result, checks } = await typeCheck([good, bad], built => {
        const index = built.indexOf(bad)
        return index === -1 ? '' : `${ROUTE}(${index + 1},21): error TS2307: Cannot find module\n`
    })
    assert.equal(result, false)
    assert.equal(checks, 2)
})

test('a type error in a dependency that only one import reaches is of that import', async t => {
    const log = t.mock.method(console, 'log', () => {})
    const bad = `${CLIENT}-bad`
    const message = 'node_modules/x/src/y.ts(3,7): error TS2322: Not assignable'
    const { result, checks } = await typeCheck([`${CLIENT}-good`, bad, `${CLIENT}-other`], built =>
        built.includes(bad) ? `${message}\n` : ''
    )
    assert.equal(result, false)
    // One for each list of the search (all, two, one, one, one), and only one with no import
    assert.equal(checks, 6)
    const lines = log.mock.calls.map(({ arguments: [line] }) => line)
    assert.deepEqual(lines.slice(0, 2), [`${bad}: ${message}`, 'tsc --noEmit: 2 of 3'])
})

test('the temporary files go away after a success and after a failure', async t => {
    const dir = scratchApp(t)
    const seen = await withTemporaryFiles(dir, async ({ write }) => {
        write(ROUTE, 'text')
        return readFileSync(join(dir, ROUTE), 'utf8')
    })
    assert.equal(seen, 'text')
    assert.equal(existsSync(join(dir, ROUTE)), false)

    const failure = withTemporaryFiles(dir, async ({ write }) => {
        write(ROUTE, 'text')
        throw new Error('no build')
    })
    await assert.rejects(failure, /no build/)
    assert.deepEqual(readdirSync(join(dir, 'app')), [])
})

test('the files that a killed run left go away at the start', async t => {
    const dir = scratchApp(t)
    mkdirSync(join(dir, 'tests/e2e'), { recursive: true })
    const old = [
        ROUTE,
        'import-proof-0.vitest.config.ts',
        'import-proof-12.playwright.config.ts',
        'tests/e2e/import-proof-3.spec.ts',
    ]
    const others = [
        'app/index.tsx',
        'tests/e2e/help.spec.ts',
        'vitest.config.ts',
        'import-proof-notes.md',
        'tests/e2e/import-proof-helper.ts',
    ]
    for (const file of [...old, ...others]) writeFileSync(join(dir, file), 'text')
    await withTemporaryFiles(dir, async () => {
        for (const file of old) assert.equal(existsSync(join(dir, file)), false, file)
        for (const file of others) assert.equal(existsSync(join(dir, file)), true, file)
    })
})

test('git and Biome ignore each temporary file', () => {
    const names = ['vitest-config', 'playwright-config', 'helpers', 'server-test-helpers']
    const texts = names.map(name => `@x/${name}`)
    const files = [ROUTE, ...texts.map(text => testingProof(text, 0).file)]
    const others = ['import-proof-notes.md', 'scripts/import-proof-0.mjs']
    const args = ['check-ignore', ...files, ...others]
    const ignored = spawnSync('git', args, { encoding: 'utf8' }).stdout
    assert.deepEqual(ignored.trim().split('\n'), files)
    const { includes } = JSON.parse(readFileSync('biome.json', 'utf8')).files
    const excluded = includes.filter(entry => entry.startsWith('!')).map(entry => entry.slice(1))
    const isExcluded = file => excluded.some(pattern => matchesGlob(file, pattern))
    assert.deepEqual([...files, ...others].filter(isExcluded), files)
})

test('a signal ends the command that runs and removes the temporary files', async t => {
    const dir = scratchApp(t)
    const script = `
        import { withTemporaryFiles } from ${JSON.stringify(import.meta.resolve('./prove-imports.mjs'))}
        try {
            await withTemporaryFiles(${JSON.stringify(dir)}, async ({ write, run }) => {
                write(${JSON.stringify(ROUTE)}, 'text')
                const command = run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
                console.log('runs')
                await command
            })
        } catch (error) {
            console.log(error.message)
        }
    `
    const child = spawn(process.execPath, ['--input-type=module', '-e', script])
    let output = ''
    child.stdout.setEncoding('utf8').on('data', text => {
        output += text
        if (text.includes('runs')) {
            assert.equal(existsSync(join(dir, ROUTE)), true)
            child.kill('SIGTERM')
        }
    })
    const status = await new Promise(done => child.on('close', done))
    assert.equal(status, 0)
    assert.match(output, /stopped by SIGTERM/)
    assert.equal(existsSync(join(dir, ROUTE)), false)
})
