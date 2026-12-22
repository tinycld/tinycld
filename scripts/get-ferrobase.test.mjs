import assert from 'node:assert/strict'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import {
    checkTools,
    ensureFerrobase,
    ferrobaseCommits,
    pinProblem,
    readPin,
} from './get-ferrobase.mjs'

const COMMIT = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)

let root
let appDir
let cacheRoot
let builds
let options

function writePin(commit) {
    writeFileSync(join(appDir, 'ferrobase-version.json'), JSON.stringify({ commit }))
}

// The fake binary holds its commit, so that a test can tell which build it got
async function build(commit, outDir) {
    builds += 1
    writeFileSync(join(outDir, 'ferrobase'), commit)
    mkdirSync(join(outDir, 'client'))
    writeFileSync(join(outDir, 'client', 'package.json'), '{}')
}

async function failing(_commit, outDir) {
    writeFileSync(join(outDir, 'ferrobase'), 'half')
    throw new Error('build failed')
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'get-ferrobase-'))
    appDir = join(root, 'lane', 'tinycld')
    cacheRoot = join(root, 'cache')
    mkdirSync(appDir, { recursive: true })
    writePin(COMMIT)
    builds = 0
    options = { appDir, cacheRoot, build }
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

test('refuses a short commit', () => {
    writePin('9d72e487')
    assert.throws(() => readPin(appDir), /40/)
})

test('builds one time for each commit', async () => {
    await ensureFerrobase(options)
    await ensureFerrobase(options)
    assert.equal(builds, 1)
})

test('a build that fails leaves no cache entry', async () => {
    await assert.rejects(ensureFerrobase({ ...options, build: failing }), /build failed/)
    assert.equal(existsSync(join(cacheRoot, COMMIT)), false)
    assert.deepEqual(readdirSync(cacheRoot), [])
})

test('a changed pin replaces ../ferrobase', async () => {
    await ensureFerrobase(options)
    writePin(OTHER)
    const { binary, client } = await ensureFerrobase(options)
    assert.equal(readFileSync(binary, 'utf8'), OTHER)
    assert.equal(client, join(root, 'lane', 'ferrobase', 'client'))
    assert.equal(existsSync(join(client, 'package.json')), true)
})

const STALE =
    'The Ferrobase binary is not at the pinned commit. Run `node scripts/get-ferrobase.mjs`.'

test('pinProblem passes only the build of the pin', async () => {
    assert.equal(pinProblem(appDir), STALE)
    await ensureFerrobase(options)
    assert.deepEqual(ferrobaseCommits(appDir), { held: COMMIT, pinned: COMMIT })
    assert.equal(pinProblem(appDir), undefined)
    writePin(OTHER)
    assert.deepEqual(ferrobaseCommits(appDir), { held: COMMIT, pinned: OTHER })
    assert.equal(pinProblem(appDir), STALE)
})

test('a missing binary is a problem, and the script puts it back', async () => {
    const { binary } = await ensureFerrobase(options)
    rmSync(binary)
    assert.equal(pinProblem(appDir), STALE)
    await ensureFerrobase(options)
    assert.equal(pinProblem(appDir), undefined)
})

test('checkTools names each tool that is missing', () => {
    checkTools(['git'])
    assert.throws(() => checkTools(['git', 'no-such-tool', 'nor-this']), /no-such-tool, nor-this/)
})

// ../ferrobase can be a source checkout of Ferrobase, which must not be deleted
test('refuses to replace a ../ferrobase that it did not make', async () => {
    const readme = join(root, 'lane', 'ferrobase', 'README.md')
    mkdirSync(join(root, 'lane', 'ferrobase'))
    writeFileSync(readme, 'mine')
    await assert.rejects(ensureFerrobase(options), /did not make/)
    assert.equal(readFileSync(readme, 'utf8'), 'mine')
})
