import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
    existsSync,
    lstatSync,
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
import { takeLock } from './clone-lock.mjs'
import { addRepo, blockersOf, childEnv, main, makeLane, packageDirFor, remove } from './lane.mjs'

// The settings of the person who runs the tests (signing, hooks) must not change the results
Object.assign(process.env, {
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
})

// The ignore rules of the real repos for work that only a lane holds
const IGNORED = '.superpowers/\ndocs/superpowers/\n.env*\nnode_modules/\n'
const LOCKFILE = 'lockfileVersion: core\n'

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
    'tagged commit': dir => {
        git(dir, 'switch', '--detach')
        git(dir, 'commit', '--allow-empty', '-m', 'local')
        git(dir, 'tag', 'keep')
        git(dir, 'switch', 'v1')
    },
    'detached commit': dir => {
        git(dir, 'switch', '--detach')
        git(dir, 'commit', '--allow-empty', '-m', 'local')
    },
    'assumed unchanged file': dir => {
        git(dir, 'update-index', '--assume-unchanged', 'README.md')
        writeFileSync(join(dir, 'README.md'), 'changed')
    },
    'skipped worktree file': dir => {
        git(dir, 'update-index', '--skip-worktree', 'README.md')
        writeFileSync(join(dir, 'README.md'), 'changed')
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
        '.gitignore': `/packages/*\n!/packages/core/\n/pnpm-lock.yaml\n.worktrees/\n${IGNORED}`,
        'pnpm-lock.core.yaml': LOCKFILE,
        'packages/core/README.md': 'core',
    })
    for (const repo of ['mail', 'drive', 'google-takeout-import']) {
        makeRemote(repo, { 'README.md': repo, '.gitignore': IGNORED })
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

// `pnpm-workspace.yaml` leaves out each `packages/*stub`, so such a feature would get no install and no message
test('a repo whose name ends with `stub` is refused', async () => {
    const refused = /"mailstub".*ends with `stub`/
    await assert.rejects(
        makeLane({ lane: 'stubs', repos: ['mailstub'], parent, remoteBase, run }),
        refused
    )
    assert.ok(!existsSync(join(parent, 'tinycld-v1-stubs')))
    await assert.rejects(addRepo({ repo: 'mailstub', appDir: parent, remoteBase, run }), refused)
    assert.deepEqual(calls, [])
})

test('add removes the links of a run that was killed', async () => {
    const appDir = join(await laneWith({}), 'tinycld')
    mkdirSync(join(appDir, 'packages'), { recursive: true })
    symlinkSync('../tests/fixtures/packages/notestub', join(appDir, 'packages/notestub'))
    await addRepo({ repo: 'mail', appDir, remoteBase, run })
    assert.equal(lstatSync(join(appDir, 'packages/notestub'), { throwIfNoEntry: false }), undefined)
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
            '../ferrobase/ferrobase build --app . --out ../tinycld-build',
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

// With no lockfile, two installs of one commit can give different trees
test('make and add give the install the lockfile of core, and keep one that exists', async () => {
    const seen = []
    const installing = (command, args, options) => {
        if (args.includes('install')) {
            seen.push(readFileSync(join(options.cwd, 'pnpm-lock.yaml'), 'utf8'))
        }
        run(command, args, options)
    }
    const laneDir = await makeLane({
        lane: 'locked',
        repos: [],
        parent,
        remoteBase,
        run: installing,
    })
    const appDir = join(laneDir, 'tinycld')
    writeFileSync(join(appDir, 'pnpm-lock.yaml'), 'local state')
    await addRepo({ repo: 'mail', appDir, remoteBase, run: installing })
    assert.deepEqual(seen, [LOCKFILE, 'local state'])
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
    ['tagged commit', 'not pushed: packages/mail'],
    ['detached commit', 'not pushed: packages/mail'],
    ['assumed unchanged file', 'hidden from status: packages/mail'],
    ['skipped worktree file', 'hidden from status: packages/mail'],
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
        'not pushed: ../extra',
        'changes: tinycld',
        'stash: packages/drive',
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
    // Another lane beside it holds the clone that runs the command
    const appDir = join(await laneWith({}), 'tinycld')
    const options = { appDir, remoteBase, run, print: () => {} }
    assert.notEqual(await main(['remove'], options), 0)
    assert.notEqual(await main(['remove', 'other'], options), 0)
    assert.equal(existsSync(laneDir), true)
    assert.equal(await main(['remove', laneDir.split('tinycld-v1-')[1]], options), 0)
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

test('make refuses a clone that is not in a lane directory', async () => {
    const elsewhere = join(root, 'other', 'code')
    mkdirSync(elsewhere, { recursive: true })
    const lines = []
    const options = {
        appDir: join(elsewhere, 'tinycld'),
        remoteBase,
        run,
        print: line => lines.push(line),
    }
    assert.equal(await main(['make', 'first'], options), 1)
    assert.match(lines.join('\n'), /must start with "tinycld-v1-"/)
    assert.equal(existsSync(join(root, 'other', 'tinycld-v1-first')), false)
    assert.deepEqual(calls, [])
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

test('a linked worktree is a blocker, also when only git ignores its changes', async () => {
    const laneDir = await laneWith({})
    const app = join(laneDir, 'tinycld')
    git(app, 'worktree', 'add', '-b', 'w', '.worktrees/w')
    writeFileSync(join(app, '.worktrees', 'w', 'packages', 'core', 'README.md'), 'changed')
    const blockers = await blockersOf(laneDir)
    assert.ok(blockers.includes('worktree: tinycld'), blockers.join())
    assert.ok(blockers.includes('changes: .worktrees/w'), blockers.join())
    await assert.rejects(remove(laneDir), /worktree: tinycld/)
    assert.equal(existsSync(join(app, '.worktrees', 'w')), true)
})

// The commit is only in the git directory of the lane, but the files of the worktree are not
test('a linked worktree outside the lane is a blocker', async () => {
    const laneDir = await laneWith({ mail: 'clean' })
    const outside = join(root, 'outside-worktree')
    git(join(laneDir, 'tinycld', 'packages', 'mail'), 'worktree', 'add', '--detach', outside)
    git(outside, 'commit', '--allow-empty', '-m', 'local')
    assert.deepEqual(await blockersOf(laneDir), [
        'not pushed: packages/mail',
        'worktree: packages/mail',
    ])
})

test('a commit of the app clone that is not pushed is a blocker', async () => {
    const laneDir = await laneWith({})
    changes['local commit'](join(laneDir, 'tinycld'))
    assert.deepEqual(await blockersOf(laneDir), ['not pushed: tinycld'])
    await assert.rejects(remove(laneDir), /not pushed: tinycld/)
})

test('a clone at any depth of the lane is checked', async () => {
    const laneDir = await laneWith({ mail: 'clean' })
    for (const dir of ['data/deep/x', 'tinycld/packages/core/vendor/y', 'ferrobase']) {
        execFileSync('git', ['clone', `${remoteBase}mail.git`, join(laneDir, dir)], {
            stdio: 'pipe',
        })
        changes.stash(join(laneDir, dir))
    }
    // Git in the app sees the clone below core as a new directory
    assert.deepEqual(await blockersOf(laneDir), [
        'stash: ../data/deep/x',
        'stash: ../ferrobase',
        'changes: tinycld',
        'stash: packages/core/vendor/y',
    ])
})

test('the Ferrobase build of the lane and node_modules are not searched', async () => {
    const laneDir = await laneWith({})
    mkdirSync(join(laneDir, 'ferrobase'))
    writeFileSync(join(laneDir, 'ferrobase', 'commit'), 'a'.repeat(40))
    for (const dir of ['ferrobase/client', 'tinycld/node_modules/dep']) {
        mkdirSync(join(laneDir, dir, '.git'), { recursive: true })
    }
    assert.deepEqual(await blockersOf(laneDir), [])
})

for (const [file, blocker] of [
    ['.superpowers/sdd/report.md', 'ignored work: packages/mail/.superpowers'],
    ['docs/superpowers/plan.md', 'ignored work: packages/mail/docs/superpowers'],
    ['.env.local', 'ignored work: packages/mail/.env.local'],
]) {
    test(`an ignored ${file} blocks remove, and --discard-ignored removes it`, async () => {
        const laneDir = await laneWith({ mail: 'clean' })
        const path = join(laneDir, 'tinycld', 'packages', 'mail', file)
        mkdirSync(join(path, '..'), { recursive: true })
        writeFileSync(path, 'mine')
        const appDir = join(await laneWith({}), 'tinycld')
        const lines = []
        const options = { appDir, remoteBase, run, print: line => lines.push(line) }
        const lane = laneDir.split('tinycld-v1-')[1]

        assert.deepEqual(await blockersOf(laneDir), [blocker])
        assert.equal(await main(['remove', lane], options), 1)
        assert.ok(lines.join('\n').includes(blocker), lines.join())
        assert.match(lines.join('\n'), /--discard-ignored/)
        assert.equal(existsSync(path), true)

        assert.equal(await main(['remove', lane, '--discard-ignored'], options), 0)
        assert.equal(existsSync(laneDir), false)
    })
}

test('ignored work of the app clone is a blocker', async () => {
    const laneDir = await laneWith({})
    writeFileSync(join(laneDir, 'tinycld', '.env'), 'KEY=1')
    assert.deepEqual(await blockersOf(laneDir), ['ignored work: .env'])
})

test('an empty .superpowers and a .env below node_modules do not block', async () => {
    const laneDir = await laneWith({ mail: 'clean' })
    const mail = join(laneDir, 'tinycld', 'packages', 'mail')
    mkdirSync(join(mail, '.superpowers'))
    mkdirSync(join(mail, 'node_modules', 'dep'), { recursive: true })
    writeFileSync(join(mail, 'node_modules', 'dep', '.env'), 'x')
    assert.deepEqual(await blockersOf(laneDir), [])
})

test('--discard-ignored does not override another blocker', async () => {
    const laneDir = await laneWith({ mail: 'stash' })
    writeFileSync(join(laneDir, 'tinycld', '.env'), 'KEY=1')
    await assert.rejects(remove(laneDir, { discardIgnored: true }), /stash: packages\/mail/)
    assert.equal(existsSync(join(laneDir, 'tinycld', '.env')), true)
})

test('the git location variables of the caller do not change the checks', async () => {
    const names = [
        'GIT_DIR',
        'GIT_WORK_TREE',
        'GIT_INDEX_FILE',
        'GIT_COMMON_DIR',
        'GIT_OBJECT_DIRECTORY',
        'GIT_ALTERNATE_OBJECT_DIRECTORIES',
        'GIT_NAMESPACE',
    ]
    const laneDir = await laneWith({ mail: 'stash' })
    try {
        for (const name of names) process.env[name] = join(root, 'nowhere')
        const env = childEnv()
        assert.deepEqual(
            names.filter(name => name in env),
            []
        )
        assert.equal(env.GIT_CONFIG_GLOBAL, '/dev/null')
        assert.deepEqual(await blockersOf(laneDir), ['stash: packages/mail'])
    } finally {
        for (const name of names) delete process.env[name]
    }
})

test('remove refuses the lane of the clone that runs it', async () => {
    const laneDir = await laneWith({})
    const appDir = join(laneDir, 'tinycld')
    await assert.rejects(remove(laneDir, { appDir }), /another clone/)
    const lines = []
    const options = { appDir, remoteBase, run, print: line => lines.push(line) }
    assert.equal(await main(['remove', laneDir.split('tinycld-v1-')[1]], options), 1)
    assert.match(lines.join('\n'), /another clone/)
    assert.equal(existsSync(appDir), true)
})

test('a failed make says that the lane stays and how to remove it', async () => {
    const failing = (command, args, options) => {
        if (args.includes('install')) throw new Error('install failed')
        run(command, args, options)
    }
    const make = () => makeLane({ lane: 'half', repos: [], parent, remoteBase, run: failing })
    const laneDir = join(parent, 'tinycld-v1-half')
    await assert.rejects(make(), error => {
        assert.match(error.message, /install failed/)
        assert.ok(error.message.includes(`${laneDir} stays`), error.message)
        assert.match(error.message, /node scripts\/lane\.mjs remove half/)
        return true
    })
    await assert.rejects(make(), error => {
        assert.doesNotMatch(error.message, /EEXIST/)
        assert.match(error.message, /exists already/)
        assert.match(error.message, /node scripts\/lane\.mjs remove half/)
        return true
    })
})

test('a failed add can run again', async () => {
    const appDir = join(await laneWith({}), 'tinycld')
    const failing = (command, args, options) => {
        if (args.includes('install')) throw new Error('install failed')
        run(command, args, options)
    }
    await assert.rejects(
        addRepo({ repo: 'mail', appDir, remoteBase, run: failing }),
        /install failed[\s\S]*add mail" again/
    )
    calls = []
    await addRepo({ repo: 'mail', appDir, remoteBase, run })
    assert.equal(calls.at(-1).line, '../ferrobase/ferrobase package check --app .')
})

test('add is refused while another run holds the clone, and writes nothing', async () => {
    const appDir = join(await laneWith({}), 'tinycld')
    const release = takeLock(appDir)
    calls = []
    await assert.rejects(addRepo({ repo: 'mail', appDir, remoteBase, run }), /holds packages\//)
    release()
    assert.deepEqual(calls, [])
    assert.ok(!existsSync(join(appDir, 'packages/mail')))
})

const doc = readFileSync(new URL('../docs/v1/workspace.md', import.meta.url), 'utf8')

test('the document gives each command that make runs', async () => {
    await makeLane({ lane: 'documented', repos: [], parent, remoteBase, run })
    const section = doc.slice(doc.indexOf('### Make a lane'), doc.indexOf('### Work in a lane'))
    for (const { line } of calls) assert.ok(section.includes(line), line)
})

test('the documented marker command lets remove check a lane made by hand', async () => {
    const laneDir = await laneWith({ mail: 'stash' })
    rmSync(join(laneDir, '.lane'))
    const command = doc.match(/^printf .*\.lane$/m)?.[0]
    assert.ok(command, 'the document has no printf command')
    const lane = laneDir.split('tinycld-v1-')[1]
    execFileSync('sh', ['-c', command.replaceAll('<lane>', lane).replaceAll('<parent>', parent)])
    await assert.rejects(remove(laneDir), /stash: packages\/mail/)
})
