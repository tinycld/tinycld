import assert from 'node:assert/strict'
import {
    chmodSync,
    existsSync,
    globSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { buildApp } from './build-warnings.mjs'
import { outDirsOf } from './out-dirs.mjs'

// In place of the binary: as a build does, it replaces the directories of `--out` and `--source-maps`
const FAKE_FERROBASE = `#!/bin/sh
while [ $# -gt 0 ]; do
    case "$1" in
        --out) out="$2" ;;
        --source-maps) maps="$2" ;;
    esac
    shift
done
rm -rf "$out" "$maps"
mkdir "$out" "$maps"
pwd > "$out/of"
pwd > "$maps/of"
echo '{"warnings":[]}'
`

function siblings(t) {
    const parent = mkdtempSync(join(tmpdir(), 'tinycld-siblings-'))
    t.after(() => rmSync(parent, { recursive: true, force: true }))
    return ['tinycld', 'tinycld-other'].map(name => {
        const app = join(parent, name)
        mkdirSync(app)
        return app
    })
}

test('two clones below one directory have no directory in common', t => {
    const paths = siblings(t).flatMap(app =>
        Object.values(outDirsOf(app)).map(path => resolve(app, path))
    )
    assert.equal(new Set(paths).size, paths.length)
})

// With the kind before the name, the clone `alone` would have `build-alone`, the directory of another one
test('the name of a clone cannot give it a directory of another clone', () => {
    const names = ['x', 'x-build', 'x-build-alone', 'alone', 'alone-x', 'maps-x']
    const paths = names.flatMap(name => Object.values(outDirsOf(`/parent/${name}`)))
    assert.equal(new Set(paths).size, paths.length)
})

test('a build of one clone does not replace the build of its sibling', t => {
    const [first, second] = siblings(t)
    const ferrobase = join(first, '../ferrobase')
    mkdirSync(ferrobase)
    writeFileSync(join(ferrobase, 'ferrobase'), FAKE_FERROBASE)
    chmodSync(join(ferrobase, 'ferrobase'), 0o755)

    assert.deepEqual(buildApp(first), { status: 'ok' })
    const { build, maps } = outDirsOf(first)
    const made = [build, maps].map(path => resolve(first, path, 'of'))
    const contents = made.map(file => readFileSync(file, 'utf8'))

    assert.deepEqual(buildApp(second), { status: 'ok' })
    assert.deepEqual(
        made.map(file => readFileSync(file, 'utf8')),
        contents
    )
    assert.ok(existsSync(resolve(second, outDirsOf(second).build, 'of')))
})

test('no other module of the scripts or of the e2e harness writes such a path itself', () => {
    const app = join(import.meta.dirname, '..')
    const files = globSync(['scripts/*.mjs', 'tests/e2e/**/*.ts', 'playwright.config.ts'], {
        cwd: app,
    }).filter(file => !file.endsWith('.test.mjs') && file !== 'scripts/out-dirs.mjs')
    const literal = /\.\.\/(build|data|native-logs)\b|['"`]build-(alone|maps)/
    const found = files.filter(file => literal.test(readFileSync(join(app, file), 'utf8')))
    assert.ok(files.includes('scripts/e2e.mjs'))
    assert.deepEqual(found, [])
})
