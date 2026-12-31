import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, globSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { steps } from './check.mjs'
import { featureProblems, pinnedOf, recipesOf } from './feature-files.mjs'
import { tempApp } from './temp-app.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = file => readFileSync(join(APP_DIR, file), 'utf8')
const recipes = recipesOf(read('CONVERSION.md'))
const rules = { ...recipes, pinned: new Set(['react', 'zod']) }

/** The files of a correct feature, with `changed` in place of some of them. */
function featureOf(changed = {}) {
    const files = {
        'tsconfig.json': JSON.stringify(recipes.tsconfig),
        '.gitignore': recipes.ignored.join('\n'),
        'package.json': JSON.stringify({ name: '@tinycld/fruit', version: '1.0.0' }),
        ...changed,
    }
    const names = Object.keys(files).filter(name => files[name] !== undefined)
    return { files: names, read: name => files[name] }
}

const problemsOf = changed => featureProblems(featureOf(changed), rules)
const manifest = fields => ({ 'package.json': JSON.stringify(fields) })

test('a feature of the recipe has no problem', () => assert.deepEqual(problemsOf(), []))

test('the recipe has the files that `ferrobase types` writes', () => {
    for (const line of [
        'server/ferrobase-env.d.ts',
        'server/ferrobase-fields.ts',
        'server/tsconfig.json',
        'ferrobase-slots.ts',
        'tsconfig.ferrobase.json',
        'ferrobase-optional.d.ts',
    ]) {
        assert.ok(recipes.ignored.includes(line), line)
    }
})

test('a `tsconfig.json` that is not that of the recipe is refused', () => {
    const weaker = { ...recipes.tsconfig, compilerOptions: { strict: false } }
    for (const text of [JSON.stringify(weaker), '{ "extends": "../x.json" }', 'no json']) {
        const [problem] = problemsOf({ 'tsconfig.json': text })
        assert.match(problem, /tsconfig\.json is not that of/, text)
    }
    assert.match(problemsOf({ 'tsconfig.json': undefined })[0], /tsconfig\.json is not there/)
})

test('a `.gitignore` with no line of a generated file is refused', () => {
    const [first, ...others] = recipes.ignored
    assert.deepEqual(problemsOf({ '.gitignore': others.join('\n') }), [
        `.gitignore has no line \`${first}\``,
    ])
    assert.equal(problemsOf({ '.gitignore': undefined }).length, recipes.ignored.length)
    // A line from the root of the repo is the same file
    const rooted = recipes.ignored.map(line => `/${line}`).join('\n')
    assert.deepEqual(problemsOf({ '.gitignore': rooted }), [])
})

test('a library of the root and a version that is not exact are refused', () => {
    const problems = problemsOf(
        manifest({
            dependencies: { zod: '4.0.0', 'fruit-parser': '^2.0.0' },
            devDependencies: { 'fruit-types': 'latest' },
        })
    )
    assert.equal(problems.length, 3, problems.join('\n'))
    assert.match(problems[0], /`zod` is a library of the root/)
    assert.match(problems[1], /`fruit-parser` needs an exact version/)
    assert.match(problems[2], /`fruit-types` needs an exact version/)
})

test('an own library with an exact version, a peer and a member of the workspace are permitted', () => {
    const fields = {
        dependencies: { 'fruit-parser': '2.0.0-beta.1', '@tinycld/core': 'workspace:*' },
        peerDependencies: { react: '*' },
    }
    assert.deepEqual(problemsOf(manifest(fields)), [])
})

test('a file and an import of the old server are refused', () => {
    const problems = problemsOf({
        'server/go.mod': 'module fruit',
        'server/main.go': 'package main',
        'pb-migrations/1_init.js': '',
        'pb-hooks/fruit.pb.js': '',
        'client/rows.ts': "import { eq } from 'pbtsdb'",
        'client/load.ts': "const pb = await import('pocketbase/cjs')",
        'client/legacy-name.ts': "// the move from 'pocketbase' is done\nexport const a = 'pbtsdb'",
    })
    assert.deepEqual(problems, [
        'server/go.mod is a file of the old server',
        'server/main.go is a file of the old server',
        'pb-migrations/1_init.js is a file of the old server',
        'pb-hooks/fruit.pb.js is a file of the old server',
        'client/rows.ts imports `pbtsdb`, which the app does not have',
        'client/load.ts imports `pocketbase`, which the app does not have',
    ])
})

test('the root pins React, and each fixture package passes but for the `.gitignore` of the app', () => {
    const pinned = pinnedOf(APP_DIR)
    assert.ok(pinned.has('react'))
    for (const manifestFile of globSync('tests/fixtures/packages/*/manifest.ts', {
        cwd: APP_DIR,
    })) {
        const dir = dirname(manifestFile)
        const readIn = name =>
            globSync(name, { cwd: join(APP_DIR, dir) }).length > 0
                ? read(join(dir, name))
                : undefined
        const files = ['tsconfig.json', 'package.json']
        const feature = { files, read: readIn }
        assert.deepEqual(featureProblems(feature, { ...recipes, ignored: [], pinned }), [], dir)
    }
})

test('`check` has the step, and the script fails for a feature with a problem', t => {
    assert.ok(steps.some(([name]) => name === 'files of the features'))

    const app = tempApp(t)
    cpSync(join(APP_DIR, 'scripts'), join(app, 'scripts'), { recursive: true })
    for (const file of ['CONVERSION.md', 'package.json']) {
        cpSync(join(APP_DIR, file), join(app, file))
    }
    symlinkSync(join(APP_DIR, 'node_modules'), join(app, 'node_modules'))
    mkdirSync(join(app, 'packages/fruit'))
    writeFileSync(join(app, 'packages/fruit/manifest.ts'), '')

    const run = spawnSync(process.execPath, ['scripts/feature-files.mjs', 'fruit'], {
        cwd: app,
        encoding: 'utf8',
    })
    assert.equal(run.status, 1, run.stderr)
    assert.match(run.stdout, /^packages\/fruit: tsconfig\.json is not there/m)
    assert.match(run.stdout, /^packages\/fruit: \.gitignore has no line/m)
})
