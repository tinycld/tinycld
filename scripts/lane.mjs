// Makes and removes a lane directory: a clone of this app, with feature repos in packages/ and the
// Ferrobase build of its pin beside it (docs/v1/workspace.md).
// It runs before the first `pnpm install` of the new lane, so it imports only Node built-ins.
import { execFileSync } from 'node:child_process'
import {
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REMOTE_BASE = 'git@github.com:tinycld/'
const BRANCH = 'v1'
const PREFIX = 'tinycld-v1-'
// `remove` deletes only a directory that holds this file with its own lane name
const MARKER = '.lane'
const NAME = /^[a-z0-9][a-z0-9-]*$/
const PACKAGE_DIRS = { 'google-takeout-import': 'gtakeout' }

const USAGE = `Usage:
  node scripts/lane.mjs make <lane> [repo...]   make ${PREFIX}<lane> beside the lane of this clone
  node scripts/lane.mjs add <repo>              clone one feature repo into this app
  node scripts/lane.mjs remove <lane>           delete ${PREFIX}<lane>, when it holds no work to lose`

export function packageDirFor(repo) {
    return PACKAGE_DIRS[repo] ?? repo
}

export async function makeLane({ lane, repos, parent, remoteBase = REMOTE_BASE, run = execute }) {
    // All names are checked first, so that a wrong one leaves no half lane
    checkName('lane', lane)
    for (const repo of repos) checkRepo(repo)

    const laneDir = join(parent, `${PREFIX}${lane}`)
    // Fails when the directory exists, so the marker never claims files of another owner
    mkdirSync(laneDir)
    writeFileSync(join(laneDir, MARKER), lane)

    const appDir = join(laneDir, 'tinycld')
    clone(run, `${remoteBase}tinycld.git`, appDir)
    for (const repo of repos) clonePackage(run, remoteBase, repo, appDir)
    assemble(run, appDir)
    ferrobase(run, appDir, ['migrate', 'check', '--app', '.'])
    run('pnpm', ['exec', 'tsc', '--noEmit'], { cwd: appDir })
    ferrobase(run, appDir, ['build', '--app', '.', '--out', '../build'])
    return laneDir
}

export async function addRepo({ repo, appDir, remoteBase = REMOTE_BASE, run = execute }) {
    checkRepo(repo)
    clonePackage(run, remoteBase, repo, appDir)
    assemble(run, appDir)
}

// Everything in the lane that exists only there
export async function blockersOf(laneDir) {
    const appDir = join(laneDir, 'tinycld')
    const blockers = []

    if (entriesOf(laneDir).some(entry => entry.name === 'tinycld')) {
        blockers.push(...cloneBlockers(appDir, 'tinycld'))
    }

    // Git in the app ignores packages/, so each thing there must be a clone that can prove it is safe
    for (const { name } of entriesOf(join(appDir, 'packages'))) {
        if (name === 'core' || name === '.DS_Store') continue
        const dir = join(appDir, 'packages', name)
        const label = `packages/${name}`
        if (existsSync(join(dir, '.git'))) blockers.push(...cloneBlockers(dir, label))
        else blockers.push(`not a git clone: ${label}`)
    }

    for (const entry of entriesOf(laneDir)) {
        const dir = join(laneDir, entry.name)
        if (entry.name === 'tinycld' || !entry.isDirectory()) continue
        if (existsSync(join(dir, '.git'))) blockers.push(...cloneBlockers(dir, `../${entry.name}`))
    }

    return blockers
}

export async function remove(laneDir) {
    checkMadeHere(laneDir)
    const blockers = await blockersOf(laneDir)
    if (blockers.length > 0) {
        throw new Error(`${laneDir} stays, because it holds work:\n${blockers.join('\n')}`)
    }
    rmSync(laneDir, { recursive: true, force: true })
}

export async function main(argv, { appDir, remoteBase, run, print }) {
    const [command, ...args] = argv
    // appDir is <parent>/<lane directory>/tinycld
    const parent = resolve(appDir, '..', '..')
    try {
        if (command === 'make' && args.length >= 1) {
            const [lane, ...repos] = args
            const laneDir = await makeLane({ lane, repos, parent, remoteBase, run })
            print(`The lane is ready: ${laneDir}`)
        } else if (command === 'add' && args.length === 1) {
            await addRepo({ repo: args[0], appDir, remoteBase, run })
            print(`Added: packages/${packageDirFor(args[0])}`)
        } else if (command === 'remove' && args.length === 1) {
            checkName('lane', args[0])
            const laneDir = join(parent, `${PREFIX}${args[0]}`)
            await remove(laneDir)
            print(`Removed: ${laneDir}`)
        } else {
            print(USAGE)
            return 1
        }
    } catch (error) {
        print(error.message)
        return 1
    }
    return 0
}

function checkName(kind, name) {
    if (!NAME.test(name)) {
        throw new Error(`${JSON.stringify(name)} is not a ${kind} name: use a-z, 0-9 and "-"`)
    }
}

function checkRepo(repo) {
    checkName('repo', repo)
    if (repo === 'core' || repo === 'tinycld') {
        throw new Error(`${repo} is a part of the app. Give only feature repos.`)
    }
}

function execute(command, args, options) {
    execFileSync(command, args, { ...options, stdio: 'inherit' })
}

function clone(run, url, dir) {
    run('git', ['clone', '-b', BRANCH, url, dir])
}

function clonePackage(run, remoteBase, repo, appDir) {
    clone(run, `${remoteBase}${repo}.git`, join(appDir, 'packages', packageDirFor(repo)))
}

function ferrobase(run, appDir, args) {
    run('../ferrobase/ferrobase', args, { cwd: appDir })
}

// The steps that a new set of packages needs
function assemble(run, appDir) {
    // The script of the lane's own clone reads the lane's own pin
    run('node', ['scripts/get-ferrobase.mjs'], { cwd: appDir })
    run('pnpm', ['install'], { cwd: appDir })
    ferrobase(run, appDir, ['types', '--app', '.'])
    ferrobase(run, appDir, ['package', 'check', '--app', '.'])
}

// Only an absent directory counts as empty. Each other read error must stop a removal.
function entriesOf(dir) {
    try {
        return readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
            a.name.localeCompare(b.name)
        )
    } catch (error) {
        if (error.code === 'ENOENT') return []
        throw error
    }
}

function cloneBlockers(dir, label) {
    // GIT_DIR and the like of the caller's shell would point git at another repo
    const env = Object.fromEntries(
        Object.entries(process.env).filter(
            ([name]) => !['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE'].includes(name)
        )
    )
    // An explicit --git-dir: from a broken clone, git would search upwards and answer for the app
    const git = (...args) =>
        execFileSync('git', [`--git-dir=${join(dir, '.git')}`, `--work-tree=${dir}`, ...args], {
            cwd: dir,
            env,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim()

    try {
        const checks = [
            // Both options override settings that can hide work
            [
                'changes',
                git(
                    'status',
                    '--porcelain',
                    '--untracked-files=normal',
                    '--ignore-submodules=none'
                ),
            ],
            ['not pushed', git('log', 'HEAD', '--branches', '--not', '--remotes', '--oneline')],
            ['stash', git('stash', 'list')],
        ]
        return checks.filter(([, output]) => output !== '').map(([reason]) => `${reason}: ${label}`)
    } catch {
        return [`cannot read: ${label}`]
    }
}

// The name, the marker and lstat together: a copy, a renamed directory or a link is refused
function checkMadeHere(laneDir) {
    const name = resolve(laneDir).split('/').at(-1)
    const marker = join(laneDir, MARKER)
    const made =
        name.startsWith(PREFIX) &&
        existsSync(marker) &&
        lstatSync(laneDir).isDirectory() &&
        readFileSync(marker, 'utf8') === name.slice(PREFIX.length)
    if (!made) {
        throw new Error(`${laneDir} stays: this script did not make it as a lane directory`)
    }
}

if (import.meta.main) {
    process.exitCode = await main(process.argv.slice(2), {
        appDir: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
        print: line => console.log(line),
    })
}
