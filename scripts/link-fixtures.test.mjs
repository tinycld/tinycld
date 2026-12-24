import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import {
    devServerOf,
    devServersIn,
    linkFixtures,
    needsFixtures,
    unlinkFixtures,
} from './link-fixtures.mjs'

let app

function write(path, text) {
    mkdirSync(join(app, path, '..'), { recursive: true })
    writeFileSync(join(app, path), text)
}
const packages = () => readdirSync(join(app, 'packages')).sort()

beforeEach(() => {
    app = realpathSync(mkdtempSync(join(tmpdir(), 'tinycld-fixtures-')))
    write('packages/core/manifest.ts', 'core')
    write('tests/fixtures/packages/onestub/manifest.ts', 'one')
    write('tests/fixtures/packages/twostub/manifest.ts', 'two')
    write('tests/fixtures/packages/notes.txt/none', '')
})
afterEach(() => rmSync(app, { recursive: true, force: true }))

test('links each fixture package, and removes only the links', () => {
    assert.deepEqual(linkFixtures(app), ['onestub', 'twostub'])
    assert.deepEqual(packages(), ['core', 'onestub', 'twostub'])
    assert.equal(readFileSync(join(app, 'packages/onestub/manifest.ts'), 'utf8'), 'one')
    unlinkFixtures(app)
    assert.deepEqual(packages(), ['core'])
    assert.ok(existsSync(join(app, 'tests/fixtures/packages/onestub/manifest.ts')))
})

test('takes away the links of a stopped run, also of a fixture that is gone', () => {
    linkFixtures(app)
    rmSync(join(app, 'tests/fixtures/packages/twostub'), { recursive: true })
    assert.deepEqual(linkFixtures(app), ['onestub'])
    assert.deepEqual(packages(), ['core', 'onestub'])
})

test('keeps a clone and a link to another place', () => {
    write('packages/widgets/manifest.ts', 'a clone')
    write('elsewhere/gadgets/manifest.ts', 'gadgets')
    symlinkSync('../elsewhere/gadgets', join(app, 'packages/gadgets'))
    linkFixtures(app)
    unlinkFixtures(app)
    assert.deepEqual(packages(), ['core', 'gadgets', 'widgets'])
})

test('refuses a clone with the name of a fixture, and links nothing', () => {
    write('packages/twostub/manifest.ts', 'a clone')
    assert.throws(() => linkFixtures(app), /name of a fixture: twostub/)
    assert.deepEqual(packages(), ['core', 'twostub'])
})

test('refuses a fixture that pnpm would take into the workspace, and links nothing', () => {
    write('tests/fixtures/packages/three/manifest.ts', 'three')
    assert.throws(() => linkFixtures(app), /must end in "stub".*: three/)
    assert.deepEqual(packages(), ['core'])
})

test('only a run with a spec of core needs the fixtures', () => {
    assert.ok(needsFixtures([]))
    assert.ok(needsFixtures(['--shard=1/2', '-g', 'a title']))
    assert.ok(needsFixtures(['tests/e2e/smoke.spec.ts']))
    assert.ok(needsFixtures(['smoke.spec.ts:12']))
    assert.ok(needsFixtures(['packages/core/tests/a.spec.ts']))
    assert.ok(needsFixtures(['packages/widgets/tests/a.spec.ts', 'tests/e2e/smoke.spec.ts']))
    assert.ok(!needsFixtures(['packages/widgets/tests/a.spec.ts', '--headed']))
    assert.ok(!needsFixtures(['packages/widgets/', '/app/packages/gadgets/tests/b.spec.ts:3']))
})

test('knows a dev server in the list of the processes', () => {
    const processes = [
        '  12 ../ferrobase/ferrobase dev --app . --data /tmp/data',
        ' 345 /bin/ferrobase dev --data /tmp/data --app=/srv/app --port 8081',
        '  67 /bin/ferrobase serve --app . --data /tmp/data',
        '  89 node scripts/e2e.mjs',
    ].join('\n')
    assert.deepEqual(devServersIn(processes), [
        { pid: '12', app: '.' },
        { pid: '345', app: '/srv/app' },
    ])
})

test('finds a dev server on this app, and none on another one', async () => {
    write('ferrobase', '#!/bin/sh\necho started\nread line\n')
    const server = spawn('/bin/sh', [join(app, 'ferrobase'), 'dev', '--app', '.'], { cwd: app })
    try {
        await once(server.stdout, 'data')
        assert.equal(devServerOf(app), String(server.pid))
        assert.equal(devServerOf(join(app, 'packages')), undefined)
    } finally {
        server.kill()
    }
})
