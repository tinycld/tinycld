import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { cloneFeatures, featureRepos } from './clone-features.mjs'

const PORTED = `import { defineManifest } from '@ferrobase/client/manifest'`

let appDir
beforeEach(() => {
    appDir = mkdtempSync(join(tmpdir(), 'tinycld-features-'))
})
afterEach(() => rmSync(appDir, { recursive: true, force: true }))

// `statuses` is the answer for the manifest of each repo
const reader =
    (repos, statuses = {}) =>
    async path => {
        const page = path.match(/&page=(\d+)$/)
        if (page) {
            const start = (Number(page[1]) - 1) * 100
            return { status: 200, body: repos.slice(start, start + 100) }
        }
        return { status: statuses[path.split('/')[3]] ?? 404 }
    }

const cloneWith = manifests => (repo, dir) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'manifest.ts'), manifests[repo])
}

test('a feature is a repo with a manifest on the branch', async () => {
    const repos = [
        { name: 'fruit' },
        { name: 'website' },
        { name: 'old', archived: true },
        { name: 'veg' },
    ]
    const read = reader(repos, { fruit: 200, old: 200, veg: 200 })
    assert.deepEqual(await featureRepos(read), ['fruit', 'veg'])
})

test('reads each page of the list', async () => {
    const repos = Array.from({ length: 101 }, (_, i) => ({ name: `r${i}` }))
    assert.deepEqual(await featureRepos(reader(repos, { r100: 200 })), ['r100'])
})

test('stops when GitHub refuses a read, and when there is no feature', async () => {
    const refused = async () => ({ status: 403, body: {} })
    await assert.rejects(featureRepos(refused), /status 403/)
    await assert.rejects(featureRepos(reader([{ name: 'fruit' }], { fruit: 500 })), /status 500/)
    await assert.rejects(featureRepos(reader([{ name: 'fruit' }])), /no feature repo/)
})

test('keeps a ported feature, and only the name of another one', async () => {
    const lines = []
    await cloneFeatures({
        appDir,
        read: reader([{ name: 'fruit' }, { name: 'veg' }], { fruit: 200, veg: 200 }),
        clone: cloneWith({ fruit: PORTED, veg: `export default { slug: 'veg' }` }),
        print: line => lines.push(line),
    })
    const manifestOf = name => readFileSync(join(appDir, 'packages', name, 'manifest.ts'), 'utf8')
    assert.equal(manifestOf('fruit'), PORTED)
    assert.match(manifestOf('veg'), /"name":"veg"/)
    assert.deepEqual(lines, [
        'packages/fruit: name and collections',
        'packages/veg: name only, not ported',
    ])
})

test('does not touch a clone that is there', async () => {
    mkdirSync(join(appDir, 'packages/fruit'), { recursive: true })
    const read = reader([{ name: 'fruit' }], { fruit: 200 })
    await assert.rejects(cloneFeatures({ appDir, read, clone: cloneWith({}) }), /exists/)
})
