import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { OUTSIDE_WORDS } from './outside-words.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = file => readFileSync(join(APP_DIR, file), 'utf8')
const isThere = path => existsSync(join(APP_DIR, path))
const text = read('CLAUDE.md')
const { scripts } = JSON.parse(read('package.json'))

// The anchor that GitHub makes for a heading
const anchor = heading =>
    heading
        .toLowerCase()
        .replace(/[^\w\- ]/g, '')
        .replaceAll(' ', '-')

const anchorsOf = markdown =>
    [...markdown.replace(/^```.*?^```/gms, '').matchAll(/^#+ (.+)$/gm)].map(m => anchor(m[1]))

test('names no part of the old stack', () =>
    assert.doesNotMatch(text, /pbtsdb|PocketBase|tinycld-pkg|packages:generate|Metro|useStore/))

test('names nothing outside this repo that serves more than one organization', () =>
    assert.doesNotMatch(text.replaceAll('`expo-router`', ''), OUTSIDE_WORDS))

test('is short enough to read in full', () => {
    const lines = text.trimEnd().split('\n').length
    assert.ok(lines <= 280, `${lines} lines`)
})

test('each script exists', () => {
    const used = [...text.matchAll(/pnpm run ([\w:-]+)/g)].map(m => m[1])
    assert.ok(used.includes('check') && used.includes('e2e'))
    for (const name of used) assert.ok(scripts[name], name)
})

test('each script file that a command runs exists', () => {
    const used = [...text.matchAll(/node (scripts\/[\w./-]+)/g)].map(m => m[1])
    assert.ok(used.length > 0)
    for (const path of used) assert.ok(isThere(path), path)
})

test('each file that it names exists', () => {
    const inDirectory = [...text.matchAll(/`((?:docs|scripts|tests)\/[\w./-]+)`/g)]
    const inRoot = [...text.matchAll(/`([\w-]+\.(?:md|json|yaml|ts|css))`/g)]
    // These names are files of a package, or local state that git ignores
    const elsewhere = [
        'schema.ts',
        'manifest.ts',
        'seed.ts',
        'ferrobase-rpc.ts',
        'ferrobase-slots.ts',
        'pnpm-lock.yaml',
    ]
    const paths = [...inDirectory, ...inRoot].map(m => m[1]).filter(p => !elsewhere.includes(p))
    for (const path of [
        'docs/v1/workspace.md',
        'tests/e2e/harness/test.ts',
        'CONVERSION.md',
        'FERROBASE-GAPS.md',
        'ferrobase-version.json',
    ]) {
        assert.ok(paths.includes(path), `the search does not find ${path}`)
    }
    for (const path of paths) assert.ok(isThere(path), path)
})

test('both files say who changes the rules', () => {
    const rule =
        'A lane that changes a rule, a command or a path changes this file in the same PR. ' +
        'A lane that finds a new kind of change writes the recipe in `CONVERSION.md`.'
    for (const file of ['CLAUDE.md', 'docs/v1/workspace.md']) {
        assert.ok(read(file).includes(rule), file)
    }
})

test('each link goes to a file and a heading that exist', () => {
    const links = [...text.matchAll(/\]\(([\w./-]+)(?:#([\w-]+))?\)/g)]
    assert.ok(links.length > 0)
    for (const [, path, heading] of links) {
        assert.ok(isThere(path), path)
        if (heading) assert.ok(anchorsOf(read(path)).includes(heading), `${path}#${heading}`)
    }
})
