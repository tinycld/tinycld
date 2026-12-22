import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { addRepo, blockersOf, main, makeLane, packageDirFor, remove } from './lane.mjs'

// The settings of the person who runs the tests (signing, hooks) must not change the results
Object.assign(process.env, {
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
})

let root
let remoteBase
let parent
let calls
let count = 0

function git(dir, ...args) {
    execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' })
}

// Git runs for real against the local remotes. Each other command is only recorded.
function run(command, args, options = {}) {
    if (command === 'git') execFileSync(command, args, { ...options, stdio: 'pipe' })
    else calls.push({ line: [command, ...args].join(' '), cwd: options.cwd })
}

function makeRemote(name, files) {
    const source = join(root, 'sources', name)
    mkdirSync(source, { recursive: true })
    git(source, 'init', '-b', 'v1')
    for (const [file, text] of Object.entries(files)) {
        mkdirSync(join(source, file, '..'), { recursive: true })
        writeFileSync(join(source, file), text)
    }
    git(source, 'add', '.')
    git(source, 'commit', '-m', 'first')
    execFileSync('git', ['clone', '--bare', source, `${remoteBase}${name}.git`], { stdio: 'pipe' })
}

const changes = {
    clean: () => {},
    'changed file': dir => writeFileSync(join(dir, 'README.md'), 'changed'),
    'new file': dir => writeFileSync(join(dir, 'new.txt'), 'new'),
    'local commit': dir => git(dir, 'commit', '--allow-empty', '-m', 'local'),
    'local branch': dir => {
        git(dir, 'switch', '-c', 'work')
        git(dir, 'commit', '--allow-empty', '-m', 'local')
        git(dir, 'switch', 'v1')
    },
    stash: dir => {
        writeFileSync(join(dir, 'README.md'), 'changed')
        git(dir, 'stash')
    },
}

async function laneWith(states) {
    count += 1
    const lane = `t${count}`
    const laneDir = await makeLane({
        lane,
        repos: Object.keys(states),
        parent,
        remoteBase,
        run,
    })
    for (const [repo, state] of Object.entries(states)) {
        changes[state](join(laneDir, 'tinycld', 'packages', packageDirFor(repo)))
    }
    return laneDir
}

before(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'lane-')))
    remoteBase = join(root, 'remotes', '/')
    parent = join(root, 'code')
    mkdirSync(remoteBase)
    mkdirSync(parent)
    makeRemote('tinycld', {
        '.gitignore': '/packages/*\n!/packages/core/\n',
        'packages/core/README.md': 'core',
    })
    for (const repo of ['mail', 'drive', 'google-takeout-import']) {
        makeRemote(repo, { 'README.md': repo })
    }
})

beforeEach(() => {
    calls = []
})

after(() => rmSync(root, { recursive: true, force: true }))

test('the package directory is the repo name, but for the takeout importer', () => {
    assert.equal(packageDirFor('google-takeout-import'), 'gtakeout')
    assert.equal(packageDirFor('mail'), 'mail')
})

test('make clones the repos and then runs the first commands in order', async () => {
    const laneDir = await makeLane({
        lane: 'order',
        repos: ['mail', 'google-takeout-import'],
        parent,
        remoteBase,
        run,
    })
    const app = join(parent, 'tinycld-v1-order', 'tinycld')
    assert.equal(laneDir, join(parent, 'tinycld-v1-order'))
    assert.equal(readFileSync(join(app, 'packages', 'mail', 'README.md'), 'utf8'), 'mail')
    assert.equal(
        readFileSync(join(app, 'packages', 'gtakeout', 'README.md'), 'utf8'),
        'google-takeout-import'
    )
    assert.deepEqual(
        calls.map(call => call.line),
        [
            'node scripts/get-ferrobase.mjs',
            'pnpm install',
            '../ferrobase/ferrobase types --app .',
            '../ferrobase/ferrobase package check --app .',
            '../ferrobase/ferrobase migrate check --app .',
            'pnpm exec tsc --noEmit',
            '../ferrobase/ferrobase build --app . --out ../build',
        ]
    )
    assert.deepEqual([...new Set(calls.map(call => call.cwd))], [app])
})

test('make stops at the first command that fails, and remove can delete the lane', async () => {
    const failing = (command, args, options) => {
        if (args.includes('install')) throw new Error('install failed')
        run(command, args, options)
    }
    await assert.rejects(
        makeLane({ lane: 'broken', repos: [], parent, remoteBase, run: failing }),
        /install failed/
    )
    assert.deepEqual(
        calls.map(call => call.line),
        ['node scripts/get-ferrobase.mjs']
    )
    await remove(join(parent, 'tinycld-v1-broken'))
    assert.equal(existsSync(join(parent, 'tinycld-v1-broken')), false)
})

test('make does not use a directory that exists', async () => {
    const mine = join(parent, 'tinycld-v1-mine', 'notes.txt')
    mkdirSync(join(mine, '..'))
    writeFileSync(mine, 'mine')
    await assert.rejects(makeLane({ lane: 'mine', repos: [], parent, remoteBase, run }), /exists/)
    await assert.rejects(remove(join(mine, '..')), /did not make/)
    assert.equal(readFileSync(mine, 'utf8'), 'mine')
})

test('make refuses a name that is not one directory', async () => {
    for (const lane of ['../x', 'a/b', '', '-x']) {
        await assert.rejects(makeLane({ lane, repos: [], parent, remoteBase, run }), /name/)
    }
    await assert.rejects(
        makeLane({ lane: 'ok', repos: ['../core'], parent, remoteBase, run }),
        /name/
    )
    await assert.rejects(makeLane({ lane: 'ok', repos: ['core'], parent, remoteBase, run }), /core/)
    assert.equal(existsSync(join(parent, 'tinycld-v1-ok')), false)
})

test('add clones one repo into the app, installs and checks', async () => {
    const appDir = join(await laneWith({}), 'tinycld')
    calls = []
    await addRepo({ repo: 'google-takeout-import', appDir, remoteBase, run })
    assert.equal(existsSync(join(appDir, 'packages', 'gtakeout', '.git')), true)
    assert.deepEqual(
        calls.map(call => call.line),
        [
            'node scripts/get-ferrobase.mjs',
            'pnpm install',
            '../ferrobase/ferrobase types --app .',
            '../ferrobase/ferrobase package check --app .',
        ]
    )
})

test('a clean lane has no blocker', async () => {
    assert.deepEqual(await blockersOf(await laneWith({ mail: 'clean' })), [])
})

for (const [state, blocker] of [
    ['changed file', 'changes: packages/mail'],
    ['new file', 'changes: packages/mail'],
    ['local commit', 'not pushed: packages/mail'],
    ['local branch', 'not pushed: packages/mail'],
    ['stash', 'stash: packages/mail'],
]) {
    test(`a ${state} is a blocker, and remove keeps the lane`, async () => {
        const laneDir = await laneWith({ mail: state })
        assert.deepEqual(await blockersOf(laneDir), [blocker])
        await assert.rejects(remove(laneDir), new RegExp(blocker))
        assert.equal(existsSync(join(laneDir, 'tinycld', 'packages', 'mail')), true)
    })
}

// The settings of one clone must not hide files that a removal would delete
test('a new file is a blocker when git status is set to hide it', async () => {
    const laneDir = await laneWith({ mail: 'new file' })
    git(join(laneDir, 'tinycld', 'packages', 'mail'), 'config', 'status.showUntrackedFiles', 'no')
    assert.deepEqual(await blockersOf(laneDir), ['changes: packages/mail'])
})

test('each clone is checked, also the app and a clone beside it', async () => {
    const laneDir = await laneWith({ mail: 'clean', drive: 'stash' })
    writeFileSync(join(laneDir, 'tinycld', 'packages', 'core', 'README.md'), 'changed')
    execFileSync('git', ['clone', `${remoteBase}mail.git`, join(laneDir, 'extra')], {
        stdio: 'pipe',
    })
    changes['local commit'](join(laneDir, 'extra'))
    assert.deepEqual(await blockersOf(laneDir), [
        'changes: tinycld',
        'stash: packages/drive',
        'not pushed: ../extra',
    ])
})

// Without this check git answers for the app clone above, which is clean
test('a clone that git cannot read is a blocker', async () => {
    const laneDir = await laneWith({ mail: 'clean' })
    const gitDir = join(laneDir, 'tinycld', 'packages', 'mail', '.git')
    rmSync(gitDir, { recursive: true })
    mkdirSync(gitDir)
    assert.deepEqual(await blockersOf(laneDir), ['cannot read: packages/mail'])
})

// Git in the app ignores packages/, so nothing else holds a copy of these files
test('a package that is not a git clone is a blocker', async () => {
    const laneDir = await laneWith({})
    mkdirSync(join(laneDir, 'tinycld', 'packages', 'fresh'))
    writeFileSync(join(laneDir, 'tinycld', 'packages', '.DS_Store'), '')
    assert.deepEqual(await blockersOf(laneDir), ['not a git clone: packages/fresh'])
})

test('remove deletes a clean lane and keeps what a link points to', async () => {
    const laneDir = await laneWith({ mail: 'clean' })
    const outside = join(root, 'outside')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'keep'), 'keep')
    mkdirSync(join(laneDir, 'data'))
    symlinkSync(outside, join(laneDir, 'data', 'link'))
    await remove(laneDir)
    assert.equal(existsSync(laneDir), false)
    assert.equal(existsSync(join(outside, 'keep')), true)
})

test('remove refuses a lane directory that was renamed', async () => {
    const laneDir = await laneWith({})
    const renamed = `${laneDir}-copy`
    renameSync(laneDir, renamed)
    await assert.rejects(remove(renamed), /did not make/)
    assert.equal(existsSync(renamed), true)
})

test('remove refuses a link to a lane directory', async () => {
    const laneDir = await laneWith({})
    const link = join(parent, 'tinycld-v1-link')
    symlinkSync(laneDir, link)
    await assert.rejects(remove(link), /did not make/)
    assert.equal(existsSync(join(laneDir, 'tinycld')), true)
})

test('the command removes only the lane that it gets by name', async () => {
    const laneDir = await laneWith({})
    const options = { appDir: join(laneDir, 'tinycld'), remoteBase, run, print: () => {} }
    assert.notEqual(await main(['remove'], options), 0)
    assert.notEqual(await main(['remove', 'other'], options), 0)
    assert.equal(existsSync(laneDir), true)
    // The parent comes from the place of the clone that runs the script
    const own = { ...options, appDir: join(laneDir, 'tinycld') }
    assert.equal(await main(['remove', laneDir.split('tinycld-v1-')[1]], own), 0)
    assert.equal(existsSync(laneDir), false)
})

test('the command makes a lane beside the lane of the clone that runs it', async () => {
    const appDir = join(await laneWith({}), 'tinycld')
    const options = { appDir, remoteBase, run, print: () => {} }
    assert.equal(await main(['make', 'sibling', 'mail'], options), 0)
    assert.equal(
        existsSync(join(parent, 'tinycld-v1-sibling', 'tinycld', 'packages', 'mail')),
        true
    )
})

test('the command shows the usage and fails without a known command', async () => {
    for (const argv of [[], ['list'], ['make'], ['add'], ['add', 'a', 'b'], ['remove', 'a', 'b']]) {
        const lines = []
        const code = await main(argv, {
            appDir: join(parent, 'x', 'tinycld'),
            remoteBase,
            run,
            print: line => lines.push(line),
        })
        assert.notEqual(code, 0)
        assert.match(lines.join('\n'), /Usage/)
    }
    assert.deepEqual(calls, [])
})
