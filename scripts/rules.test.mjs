import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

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

test('names nothing outside this repo that serves more than one organization', () => {
    assert.doesNotMatch(text, /hosting|saas|tenant/i)
    assert.doesNotMatch(text.replaceAll('`expo-router`', ''), /router/i)
})

test('is short enough to read in full', () => {
    const lines = text.trimEnd().split('\n').length
    assert.ok(lines <= 250, `${lines} lines`)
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

test('each document that it links exists', () => {
    for (const [, path] of text.matchAll(/`((?:docs|scripts)\/[\w./-]+)`/g)) {
        assert.ok(isThere(path), path)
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
