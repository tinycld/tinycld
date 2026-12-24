import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { cloneFeatures, featureRepos } from './clone-features.mjs'

const OLD = `export default { name: 'Veg', slug: 'veg' }`
const PLAIN = `export default { name: 'fruit', version: '1.0.0' }`
const SCHEMA = `export default defineSchema({})`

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

const cloneWith = repos => (repo, dir) => {
    mkdirSync(dir, { recursive: true })
    for (const [file, text] of Object.entries(repos[repo])) writeFileSync(join(dir, file), text)
}

const fileOf = (name, file) => readFileSync(join(appDir, 'packages', name, file), 'utf8')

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

test('keeps a feature with a schema, and only the name of another one', async () => {
    const lines = []
    await cloneFeatures({
        appDir,
        read: reader([{ name: 'fruit' }, { name: 'veg' }], { fruit: 200, veg: 200 }),
        clone: cloneWith({
            // A manifest with no import of `defineManifest` is valid too
            fruit: { 'manifest.ts': PLAIN, 'schema.ts': SCHEMA },
            veg: { 'manifest.ts': OLD },
        }),
        print: line => lines.push(line),
    })
    assert.equal(fileOf('fruit', 'manifest.ts'), PLAIN)
    assert.equal(fileOf('fruit', 'schema.ts'), SCHEMA)
    const stub = JSON.parse(fileOf('veg', 'manifest.ts').replace('export default ', ''))
    assert.equal(stub.name, 'veg')
    // The range of a dependant is `^1.0.0`
    assert.equal(stub.version, '1.0.0')
    assert.deepEqual(lines, [
        'packages/fruit: name and collections',
        'packages/veg: name only, no schema.ts',
    ])
})

// Ferrobase refuses the old manifest, so the isolation check fails. A stub would hide the collections.
test('keeps an old manifest that is beside a schema', async () => {
    await cloneFeatures({
        appDir,
        read: reader([{ name: 'veg' }], { veg: 200 }),
        clone: cloneWith({ veg: { 'manifest.ts': OLD, 'schema.ts': SCHEMA } }),
        print: () => {},
    })
    assert.equal(fileOf('veg', 'manifest.ts'), OLD)
})

test('builds the editor pages of the clones, after the last clone', async () => {
    const seen = []
    const copy = cloneWith({
        fruit: { 'manifest.ts': PLAIN, 'schema.ts': SCHEMA },
        veg: { 'manifest.ts': PLAIN, 'schema.ts': SCHEMA },
    })
    await cloneFeatures({
        appDir,
        read: reader([{ name: 'fruit' }, { name: 'veg' }], { fruit: 200, veg: 200 }),
        clone: (repo, dir) => {
            seen.push(repo)
            copy(repo, dir)
        },
        buildPages: async app => void seen.push(app),
        print: () => {},
    })
    assert.deepEqual(seen, ['fruit', 'veg', appDir])
})

test('does not touch a clone that is there', async () => {
    mkdirSync(join(appDir, 'packages/fruit'), { recursive: true })
    const read = reader([{ name: 'fruit' }], { fruit: 200 })
    await assert.rejects(cloneFeatures({ appDir, read, clone: cloneWith({}) }), /exists/)
})
