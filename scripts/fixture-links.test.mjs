import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { findReferences, trackedFiles } from './core-isolation.mjs'
import { devProblem, fixtureNames, linkFixtures, needsFixtures } from './fixture-links.mjs'

const APP_DIR = resolve(import.meta.dirname, '..')
const scratch = mkdtempSync(join(tmpdir(), 'tinycld-fixture-links-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

function makeApp({ fixtures = ['shortcutstub', 'notestub'], devPid } = {}) {
    const app = mkdtempSync(join(scratch, 'app-'))
    mkdirSync(join(app, 'packages/core'), { recursive: true })
    for (const name of fixtures) {
        mkdirSync(join(app, 'tests/fixtures/packages', name), { recursive: true })
        writeFileSync(join(app, 'tests/fixtures/packages', name, 'manifest.ts'), '')
    }
    if (devPid !== undefined) {
        mkdirSync(join(app, '.ferrobase'))
        writeFileSync(join(app, '.ferrobase/dev.pid'), `${devPid}\n`)
    }
    return app
}

const packagesOf = app => readdirSync(join(app, 'packages')).sort()

test('links each fixture package, and the returned function removes the links', async () => {
    const app = makeApp()
    const unlink = await linkFixtures(app)
    assert.deepEqual(packagesOf(app), ['core', 'notestub', 'shortcutstub'])
    assert.ok(existsSync(join(app, 'packages/shortcutstub/manifest.ts')))
    // Relative, so that the link stays right when the lane directory moves
    assert.equal(
        readlinkSync(join(app, 'packages/shortcutstub')),
        '../tests/fixtures/packages/shortcutstub'
    )
    await unlink()
    assert.deepEqual(packagesOf(app), ['core'])
    assert.ok(existsSync(join(app, 'tests/fixtures/packages/shortcutstub/manifest.ts')))
    await unlink()
})

test('removes a link of a stopped run, and keeps a clone, a file and a link to another place', async () => {
    const app = makeApp()
    const elsewhere = mkdtempSync(join(scratch, 'elsewhere-'))
    // No cleanup: the run stopped
    await linkFixtures(app)
    mkdirSync(join(app, 'packages/mail/.git'), { recursive: true })
    writeFileSync(join(app, 'packages/notes.txt'), '')
    symlinkSync(elsewhere, join(app, 'packages/other'))
    await (await linkFixtures(app))()
    assert.deepEqual(packagesOf(app), ['core', 'mail', 'notes.txt', 'other'])
    assert.equal(realpathSync(join(app, 'packages/other')), realpathSync(elsewhere))
})

test('removes the link of a fixture that is gone', async () => {
    const app = makeApp()
    await linkFixtures(app)
    rmSync(join(app, 'tests/fixtures/packages/notestub'), { recursive: true })
    await (await linkFixtures(app))()
    assert.deepEqual(packagesOf(app), ['core'])
})

test('a clone with the name of a fixture stops the run, and nothing changes', async () => {
    const app = makeApp()
    await linkFixtures(app)
    rmSync(join(app, 'packages/shortcutstub'))
    mkdirSync(join(app, 'packages/shortcutstub'))
    await assert.rejects(linkFixtures(app), /packages\/shortcutstub is not a link/)
    assert.deepEqual(packagesOf(app), ['core', 'notestub', 'shortcutstub'])
})

test('a link to another place with the name of a fixture stops the run', async () => {
    const app = makeApp()
    symlinkSync(mkdtempSync(join(scratch, 'elsewhere-')), join(app, 'packages/notestub'))
    await assert.rejects(linkFixtures(app), /packages\/notestub is not a link to a fixture/)
    assert.deepEqual(packagesOf(app), ['core', 'notestub'])
})

test('a dev server on the same app stops the run', async () => {
    const app = makeApp({ devPid: process.pid })
    await assert.rejects(linkFixtures(app), /a dev server runs/)
    assert.deepEqual(packagesOf(app), ['core'])
})

test('a pid file whose process is gone does not count', async () => {
    const { pid } = spawnSync(process.execPath, ['--eval', ''])
    const app = makeApp({ devPid: pid })
    assert.equal(devProblem(app), undefined)
    await (await linkFixtures(app))()
})

test('only a run of nothing but specs of features needs no fixture', () => {
    const app = makeApp()
    assert.ok(needsFixtures([], app))
    assert.ok(needsFixtures(['tests/e2e/smoke.spec.ts'], app))
    assert.ok(needsFixtures(['smoke'], app))
    assert.ok(needsFixtures(['packages/mail/tests/a.spec.ts', 'tests/e2e/smoke.spec.ts'], app))
    assert.ok(!needsFixtures(['packages/mail/tests/a.spec.ts'], app))
    assert.ok(!needsFixtures(['./packages/mail', join(app, 'packages/drive/tests')], app))
    // pnpm can hand its `--` to the script, and the arguments of Playwright are not specs
    assert.ok(!needsFixtures(['--', 'packages/mail/tests/a.spec.ts', '--', '-g', 'title'], app))
    assert.ok(needsFixtures(['--skip-build', '-g', 'title'], app))
})

// `pnpm-workspace.yaml` leaves out each `packages/*stub`: else pnpm refuses `pnpm run` while the links are there
test('the name of each fixture package ends with `stub`', () => {
    assert.match(readFileSync(join(APP_DIR, 'pnpm-workspace.yaml'), 'utf8'), /"!packages\/\*stub"/)
    const others = fixtureNames(APP_DIR).filter(name => !name.endsWith('stub'))
    assert.deepEqual(others, [])
})

// The type check of the fixtures proves the recipe that a feature copies
test('each fixture package has the tsconfig.json of "Types of a feature"', () => {
    const guide = readFileSync(join(APP_DIR, 'CONVERSION.md'), 'utf8')
    const recipes = [...guide.matchAll(/```json\n([\s\S]*?)```/g)]
        .map(([, code]) => code)
        .filter(code => code.includes('tsconfig.ferrobase.json'))
    assert.equal(recipes.length, 1)
    for (const name of fixtureNames(APP_DIR)) {
        const file = join(APP_DIR, 'tests/fixtures/packages', name, 'tsconfig.json')
        assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), JSON.parse(recipes[0]), name)
    }
})

// `core-isolation.mjs` sees only what is in packages/, and no check runs while the fixtures are linked
test('only the specs name a fixture package', () => {
    const packages = fixtureNames(APP_DIR).map(name => ({ name, collections: [] }))
    assert.ok(packages.length > 1)
    const files = trackedFiles().filter(({ path }) => !path.startsWith('tests/'))
    assert.deepEqual(findReferences({ files, packages }), [])
})
