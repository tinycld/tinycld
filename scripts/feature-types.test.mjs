// A run of `tsc` on a feature with the two projects of the recipe, in a scratch copy of the app
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
    copyFileSync,
    globSync,
    mkdirSync,
    readFileSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { featureProjects } from './check-run.mjs'
import { recipesOf } from './feature-files.mjs'
import { tempApp } from './temp-app.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const recipes = recipesOf(readFileSync(join(APP_DIR, 'CONVERSION.md'), 'utf8'))

// What `ferrobase types` writes for a feature with no peer but core, as far as `tsc` needs it here
const GENERATED = {
    compilerOptions: {
        paths: { '@tinycld/core/*': ['../core/*'] },
    },
}

/** An app with core and one feature `fruit` of the recipe, with `files` in the feature. */
function appWith(t, files) {
    const app = tempApp(t)
    for (const file of ['tsconfig.json', 'package.json', ...globSync('*.d.ts', { cwd: APP_DIR })]) {
        copyFileSync(join(APP_DIR, file), join(app, file))
    }
    for (const path of ['node_modules', 'packages/core', 'tests', '../ferrobase']) {
        symlinkSync(join(APP_DIR, path), join(app, path))
    }
    const all = {
        'tsconfig.json': JSON.stringify(recipes.tsconfig),
        'tests/tsconfig.json': JSON.stringify(recipes.testsTsconfig),
        'tsconfig.ferrobase.json': JSON.stringify(GENERATED),
        ...files,
    }
    for (const [file, text] of Object.entries(all)) {
        const path = join(app, 'packages/fruit', file)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, text)
    }
    return app
}

/** The errors of `tsc` over the projects that `check` compiles. */
function errorsOf(app) {
    const { missing, projects } = featureProjects(app, 'fruit')
    assert.deepEqual(missing, [])
    return projects.map(project => {
        const run = spawnSync(join(app, 'node_modules/.bin/tsc'), ['--noEmit', '-p', project], {
            cwd: app,
            encoding: 'utf8',
        })
        assert.ok(run.status === 0 || run.stdout.includes('error TS'), run.stdout + run.stderr)
        return run.stdout
    })
}

const SERVER_TEST = `import { startServer } from '@ferrobase/client/testing'
import { startCoreServer, testClients } from '@tinycld/core/server-test-helpers'
export const start = () => startServer({ app: process.cwd() })
export const clients = async () => testClients(await startCoreServer())
`
const SPEC_HELPER = `import { login } from '@tinycld/core/e2e-helpers'
export const open = login
export const port = process.env.PORT
`

test('a feature with a server test and no spec passes `tsc`', t => {
    const app = appWith(t, { 'server/fruit.test.ts': SERVER_TEST, 'lib/fruit.ts': 'export {}' })
    assert.deepEqual(errorsOf(app), ['', ''])
})

test('`process`, `Buffer` and `node:fs` are refused in client code, also beside a spec', t => {
    const client = `import { readFileSync } from 'node:fs'
export const read = () => [readFileSync, process.env.HOME, Buffer.from('')]
`
    const app = appWith(t, { 'lib/fruit.ts': client, 'tests/helpers.ts': SPEC_HELPER })
    const [code, tests] = errorsOf(app)
    for (const name of ['node:fs', 'process', 'Buffer']) {
        assert.match(code, new RegExp(`lib/fruit\\.ts.*'${name}'`))
    }
    assert.doesNotMatch(code, /tests\//)
    assert.equal(tests, '')
})

// Its `tsconfig.json` leaves it out, and no link in node_modules gives the peer: only the `paths` do
test('a test beside its module imports a peer by name in Vitest', t => {
    const app = appWith(t, {
        'manifest.ts': '',
        'tsconfig.ferrobase.json': JSON.stringify({
            compilerOptions: { paths: { '@tinycld/pear/*': ['../pear/*'] } },
        }),
        'lib/fruit.test.ts': `import { pear } from '@tinycld/pear/lib/pear'
import { expect, test } from 'vitest'

test('pear', () => expect(pear).toBe(1))
`,
    })
    copyFileSync(join(APP_DIR, 'vitest.config.ts'), join(app, 'vitest.config.ts'))
    // What `ferrobase types` writes of the installed packages: the plugin of `?optional` reads it
    writeFileSync(join(app, 'ferrobase-installed.json'), '{ "formatVersion": 1, "scopes": {} }')
    mkdirSync(join(app, 'packages/pear/lib'), { recursive: true })
    writeFileSync(join(app, 'packages/pear/lib/pear.ts'), 'export const pear = 1\n')

    const run = spawnSync(join(app, 'node_modules/.bin/vitest'), ['run', 'packages/fruit/'], {
        cwd: app,
        encoding: 'utf8',
    })
    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.match(run.stdout, /1 passed/)
})

test('a feature with no `tests/tsconfig.json` is not complete', t => {
    const app = tempApp(t)
    mkdirSync(join(app, 'packages/fruit'))
    writeFileSync(join(app, 'packages/fruit/tsconfig.json'), '{}')
    assert.deepEqual(featureProjects(app, 'fruit'), {
        missing: ['packages/fruit/tests/tsconfig.json'],
        projects: ['packages/fruit/tsconfig.json'],
    })
})
