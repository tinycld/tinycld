import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { promisify } from 'node:util'
import { cloneFeatures, featureRepos, gitEnv } from './clone-features.mjs'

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

// The file is in no repo, and `ferrobase schema print` of the isolation check refuses a package without it
test('writes the project file that a feature extends and git does not have', async () => {
    const tsconfig = '{ "extends": ["./tsconfig.ferrobase.json"] }'
    await cloneFeatures({
        appDir,
        read: reader([{ name: 'fruit' }], { fruit: 200 }),
        clone: cloneWith({
            fruit: { 'manifest.ts': PLAIN, 'schema.ts': SCHEMA, 'tsconfig.json': tsconfig },
        }),
        print: () => {},
    })
    assert.equal(fileOf('fruit', 'tsconfig.ferrobase.json'), '{}\n')
})

test('does not touch a clone that is there', async () => {
    mkdirSync(join(appDir, 'packages/fruit'), { recursive: true })
    const read = reader([{ name: 'fruit' }], { fruit: 200 })
    await assert.rejects(cloneFeatures({ appDir, read, clone: cloneWith({}) }), /exists/)
})

const TOKEN = 'ghs_onlyForThisTest'
const SECRETS = [TOKEN, Buffer.from(`x-access-token:${TOKEN}`).toString('base64')]

/** Runs `gitClone` in a process of its own, as CI does, and gives all that it prints. */
async function cloneInProcess(host, dir, env) {
    const script = new URL('./clone-features.mjs', import.meta.url).href
    const code = `import { gitClone } from ${JSON.stringify(script)}
        gitClone('fruit', ${JSON.stringify(dir)}, ${JSON.stringify(host)})`
    const args = ['--input-type=module', '-e', code]
    const options = { env: { ...process.env, ...env } }
    return promisify(execFile)(process.execPath, args, options).then(
        ({ stdout, stderr }) => ({ isDone: true, output: stdout + stderr }),
        ({ stdout, stderr }) => ({ isDone: false, output: stdout + stderr })
    )
}

/** A host that gives each request to `answer`, and keeps the headers. */
async function startHost(t, answer) {
    const seen = []
    const server = createServer((request, response) => {
        seen.push(request.headers)
        answer(request, response)
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => server.close())
    return { url: `http://127.0.0.1:${server.address().port}/`, seen }
}

const refuse = (_, response) => response.writeHead(403).end()

const hasSecret = text => SECRETS.some(secret => text.includes(secret))

/** Without the git config of this machine, which can sign each commit. */
const NO_CONFIG = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }

const headerFor = url =>
    spawnSync('git', ['config', '--get-urlmatch', 'http.extraheader', url], {
        env: { ...gitEnv(TOKEN), ...NO_CONFIG },
        cwd: appDir,
        encoding: 'utf8',
    }).stdout.trim()

test('git gives the token to github.com, and to no other host', () => {
    assert.equal(
        headerFor('https://github.com/tinycld/fruit.git'),
        `AUTHORIZATION: basic ${SECRETS[1]}`
    )
    for (const url of [
        'https://example.com/tinycld/fruit.git',
        'https://github.com.example.com/tinycld/fruit.git',
        'https://api.github.com/tinycld/fruit.git',
        'http://github.com/tinycld/fruit.git',
    ]) {
        assert.equal(headerFor(url), '', url)
    }
})

test('git gets the token only in the header', () => {
    const env = Object.entries(gitEnv(TOKEN)).filter(([, value]) => hasSecret(value))
    assert.deepEqual(env, [['GIT_CONFIG_VALUE_0', `AUTHORIZATION: basic ${SECRETS[1]}`]])
})

test('a clone sends the token, and a refused one does not print it', async t => {
    const host = await startHost(t, refuse)
    const env = { GITHUB_TOKEN: TOKEN }
    const { isDone, output } = await cloneInProcess(host.url, join(appDir, 'clone'), env)
    assert.equal(isDone, false)
    assert.match(output, /403/)
    assert.ok(!hasSecret(output))
    const sent = host.seen.map(({ authorization }) => authorization)
    assert.deepEqual(sent, [`basic ${SECRETS[1]}`])
})

// git would send the header to the second host with its next request
test('a clone does not follow a redirect with the token', async t => {
    const other = await startHost(t, refuse)
    const host = await startHost(t, ({ url }, response) =>
        response.writeHead(302, { location: other.url + url.slice(1) }).end()
    )
    const env = { GITHUB_TOKEN: TOKEN }
    const { isDone, output } = await cloneInProcess(host.url, join(appDir, 'clone'), env)
    assert.equal(isDone, false)
    assert.ok(!hasSecret(output))
    assert.equal(host.seen.length, 1)
    assert.deepEqual(other.seen, [])
})

test('with no token, a clone sends no header', async t => {
    const host = await startHost(t, refuse)
    await cloneInProcess(host.url, join(appDir, 'clone'), { GITHUB_TOKEN: '' })
    assert.equal(host.seen.length, 1)
    assert.equal(host.seen[0].authorization, undefined)
    assert.equal(gitEnv(undefined).GIT_CONFIG_COUNT, process.env.GIT_CONFIG_COUNT)
})

test('a clone does not keep the token', async () => {
    const source = join(appDir, 'tinycld/fruit.git')
    execFileSync('git', ['init', '--quiet', '--initial-branch', 'v1', source])
    const author = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com']
    const commit = ['commit', '--quiet', '--allow-empty', '--message', 'First']
    execFileSync('git', [...author, ...commit], {
        cwd: source,
        env: { ...gitEnv(), ...NO_CONFIG },
    })
    const dir = join(appDir, 'clone')
    const env = { GITHUB_TOKEN: TOKEN }
    const { isDone, output } = await cloneInProcess(`file://${appDir}/`, dir, env)
    assert.ok(isDone, output)
    assert.ok(!hasSecret(output + readFileSync(join(dir, '.git/config'), 'utf8')))
})
