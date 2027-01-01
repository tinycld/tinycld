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
import { LOCK_FILE, takeLock } from './clone-lock.mjs'
import { findReferences, trackedFiles } from './core-isolation.mjs'
import { recipesOf } from './feature-files.mjs'
import {
    coreFixtureNames,
    devProblem,
    e2eLinks,
    featuresUnderTest,
    fixtureNames,
    holdFixtures,
    linksProblem,
    needsFixtures,
    withFixtures,
} from './fixture-links.mjs'

const APP_DIR = resolve(import.meta.dirname, '..')
const scratch = mkdtempSync(join(tmpdir(), 'tinycld-fixture-links-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const gonePid = () => spawnSync(process.execPath, ['--eval', '']).pid

function makeApp({ fixtures = ['shortcutstub', 'notestub'], devPid } = {}) {
    const app = mkdtempSync(join(scratch, 'app-'))
    mkdirSync(join(app, 'packages/core'), { recursive: true })
    mkdirSync(join(app, '.ferrobase'))
    for (const name of fixtures) {
        mkdirSync(join(app, 'tests/fixtures/packages', name), { recursive: true })
        writeFileSync(join(app, 'tests/fixtures/packages', name, 'manifest.ts'), '')
    }
    if (devPid !== undefined) writeFileSync(join(app, '.ferrobase/dev.pid'), `${devPid}\n`)
    return app
}

const packagesOf = app => readdirSync(join(app, 'packages')).sort()

/** A run that was killed: its links and its lock stay. */
function killedRun(app) {
    holdFixtures(app).link()
    writeFileSync(join(app, LOCK_FILE), JSON.stringify({ pid: gonePid() }))
}

test('links each fixture package, and `release` removes the links and the lock', () => {
    const app = makeApp()
    const hold = holdFixtures(app)
    assert.deepEqual(packagesOf(app), ['core'])
    hold.link()
    assert.deepEqual(packagesOf(app), ['core', 'notestub', 'shortcutstub'])
    assert.ok(existsSync(join(app, 'packages/shortcutstub/manifest.ts')))
    // Relative, so that the link stays right when the lane directory moves
    assert.equal(
        readlinkSync(join(app, 'packages/shortcutstub')),
        '../tests/fixtures/packages/shortcutstub'
    )
    assert.equal(JSON.parse(readFileSync(join(app, LOCK_FILE), 'utf8')).pid, process.pid)
    hold.release()
    assert.deepEqual(packagesOf(app), ['core'])
    assert.ok(!existsSync(join(app, LOCK_FILE)))
    assert.ok(existsSync(join(app, 'tests/fixtures/packages/shortcutstub/manifest.ts')))
    hold.release()
})

test('a second run is refused while the first holds the clone, and changes nothing', () => {
    const app = makeApp()
    const first = holdFixtures(app)
    first.link()
    assert.throws(() => holdFixtures(app), /holds packages\//)
    assert.deepEqual(packagesOf(app), ['core', 'notestub', 'shortcutstub'])
    first.release()
})

test('an e2e run is refused while a build holds the clone', () => {
    const app = makeApp()
    const release = takeLock(app)
    assert.throws(() => holdFixtures(app), /holds packages\//)
    release()
    holdFixtures(app).release()
})

test('takes over from a run that was killed, and removes its links at once', () => {
    const app = makeApp()
    killedRun(app)
    // A run of features must not build with them
    const hold = holdFixtures(app)
    assert.deepEqual(packagesOf(app), ['core'])
    hold.release()
})

test('`release` says that `afterUnlink` failed, and lets go also then', () => {
    for (const [result, released] of [
        [false, false],
        [true, true],
    ]) {
        const app = makeApp()
        const hold = holdFixtures(app, { afterUnlink: () => result })
        hold.link()
        assert.equal(hold.release(), released)
        assert.ok(!existsSync(join(app, LOCK_FILE)))
    }
})

test('a throw of `afterUnlink` also lets go of the clone', () => {
    const app = makeApp()
    const afterUnlink = () => {
        throw new Error('no types')
    }
    const hold = holdFixtures(app, { afterUnlink })
    hold.link()
    assert.throws(() => hold.release(), /no types/)
    assert.ok(!existsSync(join(app, LOCK_FILE)))
})

test('lets go of the clone when it cannot start to hold', () => {
    const app = makeApp()
    rmSync(join(app, 'packages'), { recursive: true })
    writeFileSync(join(app, 'packages'), '')
    assert.throws(() => holdFixtures(app))
    assert.ok(!existsSync(join(app, LOCK_FILE)))
})

test('a holder that has the lock already takes none, and keeps it', () => {
    const app = makeApp()
    const release = takeLock(app)
    const hold = holdFixtures(app, { isLocked: true })
    hold.link()
    hold.release()
    assert.deepEqual(packagesOf(app), ['core'])
    assert.ok(existsSync(join(app, LOCK_FILE)))
    release()
})

test('calls `afterUnlink` one time, after the links are gone', () => {
    const app = makeApp()
    const seen = []
    const hold = holdFixtures(app, { afterUnlink: () => seen.push(packagesOf(app)) })
    hold.release()
    assert.deepEqual(seen, [])

    const second = holdFixtures(app, { afterUnlink: () => seen.push(packagesOf(app)) })
    second.link()
    second.unlink()
    second.release()
    assert.deepEqual(seen, [['core']])
})

test('keeps a clone, a file and a link to another place', () => {
    const app = makeApp()
    const elsewhere = mkdtempSync(join(scratch, 'elsewhere-'))
    killedRun(app)
    mkdirSync(join(app, 'packages/mail/.git'), { recursive: true })
    writeFileSync(join(app, 'packages/notes.txt'), '')
    symlinkSync(elsewhere, join(app, 'packages/other'))
    const hold = holdFixtures(app)
    hold.link()
    hold.release()
    assert.deepEqual(packagesOf(app), ['core', 'mail', 'notes.txt', 'other'])
    assert.equal(realpathSync(join(app, 'packages/other')), realpathSync(elsewhere))
})

test('removes the link of a fixture that is gone', () => {
    const app = makeApp()
    killedRun(app)
    rmSync(join(app, 'tests/fixtures/packages/notestub'), { recursive: true })
    holdFixtures(app).release()
    assert.deepEqual(packagesOf(app), ['core'])
})

test('a clone with the name of a fixture stops the link, and nothing changes', () => {
    const app = makeApp()
    mkdirSync(join(app, 'packages/shortcutstub'))
    const hold = holdFixtures(app)
    assert.throws(() => hold.link(), /packages\/shortcutstub is not a link/)
    assert.deepEqual(packagesOf(app), ['core', 'shortcutstub'])
    hold.release()
})

test('a link to another place with the name of a fixture stops the link', () => {
    const app = makeApp()
    symlinkSync(mkdtempSync(join(scratch, 'elsewhere-')), join(app, 'packages/notestub'))
    const hold = holdFixtures(app)
    assert.throws(() => hold.link(), /packages\/notestub is not a link to a fixture/)
    assert.deepEqual(packagesOf(app), ['core', 'notestub'])
    hold.release()
})

test('a dev server on the same app stops the link, and not a run without fixtures', () => {
    const app = makeApp({ devPid: process.pid })
    const hold = holdFixtures(app)
    assert.throws(() => hold.link(), /a dev server runs/)
    assert.deepEqual(packagesOf(app), ['core'])
    hold.release()
})

test('a pid file whose process is gone does not count', () => {
    const app = makeApp({ devPid: gonePid() })
    assert.equal(devProblem(app), undefined)
    const hold = holdFixtures(app)
    hold.link()
    hold.release()
})

test('a build that did not link the fixtures is refused while a link is there', () => {
    const app = makeApp()
    assert.equal(linksProblem(app), undefined)
    killedRun(app)
    assert.match(linksProblem(app), /packages\/\w+ is a link to a fixture package/)
})

test('`withFixtures` gives the result of a function that sees the links, and lets go after it', async () => {
    const app = makeApp()
    const listeners = process.listenerCount('SIGINT')
    const outcome = await withFixtures(app, () => ({ status: 'ok', seen: packagesOf(app) }))
    assert.deepEqual(outcome, { status: 'ok', seen: ['core', 'notestub', 'shortcutstub'] })
    assert.deepEqual(packagesOf(app), ['core'])
    assert.ok(!existsSync(join(app, LOCK_FILE)))
    assert.equal(process.listenerCount('SIGINT'), listeners)
})

test('`withFixtures` fails with the reason when it cannot link, and takes its signal handlers away', async () => {
    const app = makeApp({ devPid: process.pid })
    const listeners = process.listenerCount('SIGINT')
    const outcome = await withFixtures(app, () => assert.fail('there are no links'))
    assert.equal(outcome.status, 'failed')
    assert.match(outcome.output, /a dev server runs/)
    assert.ok(!existsSync(join(app, LOCK_FILE)))
    assert.equal(process.listenerCount('SIGINT'), listeners)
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
    const others = coreFixtureNames(APP_DIR).filter(name => !name.endsWith('stub'))
    assert.deepEqual(others, [])
})

// The type check of the fixtures proves the recipe that a feature copies
test('each fixture package has the two tsconfig.json of "Types of a feature"', () => {
    const recipes = recipesOf(readFileSync(join(APP_DIR, 'CONVERSION.md'), 'utf8'))
    for (const name of coreFixtureNames(APP_DIR)) {
        for (const [file, recipe] of [
            ['tsconfig.json', recipes.tsconfig],
            ['tests/tsconfig.json', recipes.testsTsconfig],
        ]) {
            const path = join(APP_DIR, 'tests/fixtures/packages', name, file)
            assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), recipe, `${name}/${file}`)
        }
    }
})

// The specs and the tests of core can name a fixture. Its code that runs cannot.
const isTest = path => path.startsWith('tests/') || /\.test\.tsx?$/.test(path)

// `core-isolation.mjs` knows the packages that are in packages/: in a check it does not know the fixtures
test('only the specs and the tests name a fixture package', () => {
    const packages = coreFixtureNames(APP_DIR).map(name => ({ name, collections: [] }))
    assert.ok(packages.length > 1)
    const files = trackedFiles().filter(({ path }) => !isTest(path))
    assert.deepEqual(findReferences({ files, packages }), [])
    assert.ok(isTest('packages/core/server/automation/package-entry.test.ts'))
    assert.ok(!isTest('packages/core/server/automation/package-entry.ts'))
})

// The fixture step of `check` compiles a fixture as a feature. The `tsc` of core would read it with the paths of core.
test('the `tsc` of the app leaves the fixtures out', () => {
    const text = readFileSync(join(APP_DIR, 'tsconfig.json'), 'utf8')
    assert.match(text, /"exclude": \[[^\]]*"tests\/fixtures"/)
})

test('Biome leaves out each generated file of a fixture that it leaves out of a feature', () => {
    const { includes } = JSON.parse(readFileSync(join(APP_DIR, 'biome.json'), 'utf8')).files
    const ofFeature = includes.filter(
        entry => entry.startsWith('!packages/*/') && !entry.includes('/tests/fixtures/')
    )
    assert.ok(ofFeature.length > 1)
    const missing = ['!tests/fixtures/packages/*/', '!packages/*/tests/fixtures/packages/*/']
        .flatMap(place => ofFeature.map(entry => entry.replace('!packages/*/', place)))
        .filter(entry => !includes.includes(entry))
    assert.deepEqual(missing, [])
})

/** A feature clone in packages/ with its own fixture packages. */
function addFeature(app, feature, fixtures = []) {
    mkdirSync(join(app, 'packages', feature), { recursive: true })
    writeFileSync(join(app, 'packages', feature, 'manifest.ts'), '')
    for (const name of fixtures) {
        const dir = join(app, 'packages', feature, 'tests/fixtures/packages', name)
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, 'manifest.ts'), '')
    }
}

test('links the fixtures of core and of each feature, and removes both', () => {
    const app = makeApp()
    addFeature(app, 'fruit', ['fruitstub'])
    addFeature(app, 'mail')
    const hold = holdFixtures(app)
    hold.link()
    const linked = ['core', 'fruit', 'fruitstub', 'mail', 'notestub', 'shortcutstub']
    assert.deepEqual(packagesOf(app), linked)
    assert.equal(
        readlinkSync(join(app, 'packages/fruitstub')),
        'fruit/tests/fixtures/packages/fruitstub'
    )
    assert.ok(existsSync(join(app, 'packages/fruitstub/manifest.ts')))
    assert.match(linksProblem(app), /is a link to a fixture package/)
    // A second `link` removes and makes the links of both places again
    hold.link()
    assert.deepEqual(packagesOf(app), linked)
    hold.release()
    assert.deepEqual(packagesOf(app), ['core', 'fruit', 'mail'])
    assert.ok(existsSync(join(app, 'packages/fruit/tests/fixtures/packages/fruitstub/manifest.ts')))
})

test('with features given, links their fixtures only', () => {
    const app = makeApp()
    addFeature(app, 'fruit', ['fruitstub'])
    addFeature(app, 'nut', ['nutstub'])
    assert.deepEqual(fixtureNames(app, ['fruit']), ['fruitstub'])
    assert.deepEqual(fixtureNames(app, ['core', 'nothing']), [])
    const hold = holdFixtures(app)
    hold.link(['fruit'])
    assert.deepEqual(packagesOf(app), ['core', 'fruit', 'fruitstub', 'nut'])
    hold.release()
})

test('removes the link of a feature fixture after its feature is gone', () => {
    const app = makeApp()
    addFeature(app, 'fruit', ['fruitstub'])
    killedRun(app)
    rmSync(join(app, 'packages/fruit'), { recursive: true })
    assert.match(linksProblem(app), /is a link to a fixture package/)
    holdFixtures(app).release()
    assert.deepEqual(packagesOf(app), ['core'])
})

test('two fixtures with one name stop the link with both places, and nothing changes', () => {
    for (const [first, second, places] of [
        ['fruit', 'nut', /packages\/fruit\/tests.* and packages\/nut\/tests/],
        ['fruit', undefined, /tests\/fixtures\/packages\/notestub and packages\/fruit\/tests/],
    ]) {
        const app = makeApp()
        addFeature(app, first, ['notestub'])
        if (second) addFeature(app, second, ['notestub'])
        if (second) rmSync(join(app, 'tests/fixtures/packages/notestub'), { recursive: true })
        const before = packagesOf(app)
        const hold = holdFixtures(app)
        assert.throws(() => hold.link(), places)
        assert.deepEqual(packagesOf(app), before)
        hold.release()
    }
})

// `pnpm-workspace.yaml` would take another name into the workspace, and pnpm then refuses `pnpm run`
test('a fixture of a feature whose name does not end with `stub` stops the link', () => {
    const app = makeApp()
    addFeature(app, 'fruit', ['fruitfake'])
    const hold = holdFixtures(app)
    assert.throws(() => hold.link(), /fruitfake: the name of a fixture package ends with `stub`/)
    assert.deepEqual(packagesOf(app), ['core', 'fruit'])
    hold.release()
})

test('an e2e run links all fixtures for specs of core, and else those of the features under test', () => {
    const app = makeApp()
    addFeature(app, 'fruit', ['fruitstub'])
    addFeature(app, 'mail')
    assert.deepEqual(e2eLinks([], app), { features: undefined })
    assert.deepEqual(e2eLinks(['tests/e2e/smoke.spec.ts', 'packages/fruit/'], app), {
        features: undefined,
    })
    assert.deepEqual(e2eLinks(['packages/mail/', 'packages/fruit/'], app), {
        features: ['mail', 'fruit'],
    })
    // The app of a feature with no fixture has no link, as before
    assert.equal(e2eLinks(['packages/mail/'], app), undefined)
})

test('names the features whose specs an e2e run has', () => {
    const app = makeApp()
    const of = args => featuresUnderTest(args, app)
    assert.deepEqual(of([]), [])
    assert.deepEqual(of(['tests/e2e/smoke.spec.ts']), [])
    assert.deepEqual(
        of([
            'packages/mail/tests/a.spec.ts',
            './packages/fruit/',
            join(app, 'packages/mail/tests'),
            'packages/core',
            '--',
            '-g',
            'title',
        ]),
        ['mail', 'fruit']
    )
})
