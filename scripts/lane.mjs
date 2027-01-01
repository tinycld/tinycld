// Makes and removes a lane directory: a clone of this app, with feature repos in packages/ and the
// Ferrobase build of its pin beside it (docs/v1/workspace.md).
// It runs before the first `pnpm install` of the new lane, so it imports no npm package.
import './node-version.mjs'
import { execFileSync } from 'node:child_process'
import {
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stopIfSignalled, throughSignals } from './clone-lock.mjs'
import { holdFixtures } from './fixture-links.mjs'
import { outDirsOf } from './out-dirs.mjs'
import { renameBindings, startProjects } from './type-files.mjs'

const REMOTE_BASE = 'git@github.com:tinycld/'
const BRANCH = 'v1'
const PREFIX = 'tinycld-v1-'
// `remove` deletes only a directory that holds this file with its own lane name
const MARKER = '.lane'
const NAME = /^[a-z0-9][a-z0-9-]*$/
const PACKAGE_DIRS = { 'google-takeout-import': 'gtakeout' }
const OWN_APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const IGNORED_WORK = 'ignored work: '
// Each of these makes git look at another repo, or read a pathspec in another way
const GIT_VARIABLES = [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_NAMESPACE',
    'GIT_LITERAL_PATHSPECS',
    'GIT_GLOB_PATHSPECS',
    'GIT_NOGLOB_PATHSPECS',
    'GIT_ICASE_PATHSPECS',
]

const USAGE = `Usage:
  node scripts/lane.mjs make <lane> [repo...]   make ${PREFIX}<lane> beside the lane of this clone
  node scripts/lane.mjs add <repo>              clone one feature repo into this app
  node scripts/lane.mjs remove <lane>           delete ${PREFIX}<lane>, when it holds no work to lose
      --discard-ignored                         also delete ignored work: .superpowers/,
                                                docs/superpowers/ and .env* files`

export function packageDirFor(repo) {
    return PACKAGE_DIRS[repo] ?? repo
}

export async function makeLane({ lane, repos, parent, remoteBase = REMOTE_BASE, run = execute }) {
    // All names are checked first, so that a wrong one leaves no half lane
    checkName('lane', lane)
    for (const repo of repos) checkRepo(repo)

    const laneDir = join(parent, `${PREFIX}${lane}`)
    const removal = `node scripts/lane.mjs remove ${lane}`
    // Fails when the directory exists, so the marker never claims files of another owner
    try {
        mkdirSync(laneDir)
    } catch (error) {
        if (error.code !== 'EEXIST') throw error
        throw new Error(
            `${laneDir} exists already. Use another lane name, or run "${removal}" first.`
        )
    }
    writeFileSync(join(laneDir, MARKER), lane)

    // No lock of the clone: the lane is new, so no other run works in it
    try {
        fillLane({ laneDir, repos, remoteBase, run })
    } catch (error) {
        throw new Error(
            `${error.message}\n${laneDir} stays. To remove it, run "${removal}" in this clone.`,
            { cause: error }
        )
    }
    return laneDir
}

function fillLane({ laneDir, repos, remoteBase, run }) {
    const appDir = join(laneDir, 'tinycld')
    clone(run, `${remoteBase}tinycld.git`, appDir)
    for (const repo of repos) clonePackage(run, remoteBase, repo, appDir)
    assemble(run, appDir)
    ferrobase(run, appDir, ['migrate', 'check', '--app', '.'])
    run('pnpm', ['exec', 'tsc', '--noEmit'], { cwd: appDir })
    ferrobase(run, appDir, ['build', '--app', '.', '--out', outDirsOf(appDir).build])
}

export async function addRepo({ repo, appDir, remoteBase = REMOTE_BASE, run = execute }) {
    checkRepo(repo)
    const dir = `packages/${packageDirFor(repo)}`
    // It changes packages/, which a build or an e2e run of this app reads. The hold also removes the links of a killed
    // run, which `pnpm install` and `ferrobase types` would else take for features.
    await throughSignals(async stopped => {
        const hold = holdFixtures(appDir)
        try {
            // A clone from a run that failed later stays, so that the same command can finish the work
            if (!existsSync(join(appDir, dir, '.git'))) clonePackage(run, remoteBase, repo, appDir)
            await stopIfSignalled(stopped)
            assemble(run, appDir)
        } catch (error) {
            throw new Error(
                `${error.message}\nRun "node scripts/lane.mjs add ${repo}" again. It keeps a clone in ${dir}; delete that directory first only if the clone is not complete.`,
                { cause: error }
            )
        } finally {
            hold.release()
        }
    })
}

// Everything in the lane that exists only there
export async function blockersOf(laneDir) {
    const appDir = join(laneDir, 'tinycld')
    const blockers = []

    if (entriesOf(laneDir).some(entry => entry.name === 'tinycld')) {
        if (!existsSync(join(appDir, '.git'))) blockers.push('cannot read: tinycld')
    }

    for (const dir of clonesIn(laneDir, laneDir)) {
        const label = dir === appDir ? 'tinycld' : relative(appDir, dir) || '.'
        blockers.push(...cloneBlockers(dir, label))
    }

    // Git in the app ignores packages/, so each thing there must be a clone that can prove it is safe
    for (const { name } of entriesOf(join(appDir, 'packages'))) {
        if (name === 'core' || name === '.DS_Store') continue
        if (!existsSync(join(appDir, 'packages', name, '.git'))) {
            blockers.push(`not a git clone: packages/${name}`)
        }
    }

    return blockers
}

export async function remove(laneDir, { appDir = OWN_APP_DIR, discardIgnored = false } = {}) {
    checkMadeHere(laneDir)
    if (holds(laneDir, appDir)) {
        throw new Error(`${laneDir} stays: this script runs from it. Run it from another clone.`)
    }
    const blockers = (await blockersOf(laneDir)).filter(
        blocker => !(discardIgnored && blocker.startsWith(IGNORED_WORK))
    )
    if (blockers.length > 0) {
        const hint = blockers.some(blocker => blocker.startsWith(IGNORED_WORK))
            ? '\nTo delete the ignored work also, add --discard-ignored.'
            : ''
        throw new Error(`${laneDir} stays, because it holds work:\n${blockers.join('\n')}${hint}`)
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
            checkInLane(appDir)
            const laneDir = await makeLane({ lane, repos, parent, remoteBase, run })
            print(`The lane is ready: ${laneDir}`)
        } else if (command === 'add' && args.length === 1) {
            await addRepo({ repo: args[0], appDir, remoteBase, run })
            print(`Added: packages/${packageDirFor(args[0])}`)
        } else if (command === 'remove' && isRemoval(args)) {
            checkName('lane', args[0])
            const laneDir = join(parent, `${PREFIX}${args[0]}`)
            await remove(laneDir, { appDir, discardIgnored: args.length === 2 })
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

export function childEnv() {
    return Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !GIT_VARIABLES.includes(name))
    )
}

function isRemoval([lane, flag, ...rest]) {
    return (
        lane !== undefined && rest.length === 0 && [undefined, '--discard-ignored'].includes(flag)
    )
}

// `make` puts the new lane two levels above the app. From another layout that is a directory that nobody expects.
function checkInLane(appDir) {
    const laneDir = resolve(appDir, '..')
    if (!basename(laneDir).startsWith(PREFIX)) {
        throw new Error(
            `This clone is in ${laneDir}, and the name of that directory must start with "${PREFIX}". Clone ${REMOTE_BASE}tinycld.git (branch ${BRANCH}) to <parent>/${PREFIX}<lane>/tinycld and run the command there (docs/v1/workspace.md, "Make a lane").`
        )
    }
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
    // pnpm-workspace.yaml leaves out each `packages/*stub`, so pnpm would install nothing of it and say nothing
    if (packageDirFor(repo).endsWith('stub')) {
        throw new Error(
            `"${repo}" cannot be a feature: a package whose name ends with \`stub\` is a fixture of the tests.`
        )
    }
}

function execute(command, args, options) {
    execFileSync(command, args, { ...options, env: childEnv(), stdio: 'inherit' })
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
    seedLockfile(appDir)
    run('pnpm', ['install'], { cwd: appDir })
    startProjects(appDir)
    ferrobase(run, appDir, ['types', '--app', '.'])
    renameBindings(appDir)
    ferrobase(run, appDir, ['package', 'check', '--app', '.'])
}

// With no lockfile, two installs of one commit can give different trees. pnpm keeps the versions of core and adds
// those of the features. A lockfile that exists is the state of this lane, and it stays.
function seedLockfile(appDir) {
    const lockfile = join(appDir, 'pnpm-lock.yaml')
    if (!existsSync(lockfile)) copyFileSync(join(appDir, 'pnpm-lock.core.yaml'), lockfile)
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

// Each directory of the lane with a .git, at any depth: all of them go when the lane goes
function clonesIn(dir, laneDir) {
    const entries = entriesOf(dir)
    const found = entries.some(entry => entry.name === '.git') ? [dir] : []
    for (const entry of entries) {
        if (!entry.isDirectory() || entry.name === '.git' || entry.name === 'node_modules') continue
        const child = join(dir, entry.name)
        // Only the build that get-ferrobase.mjs made. A source checkout there can hold work.
        const isBuild =
            dir === laneDir && entry.name === 'ferrobase' && existsSync(join(child, 'commit'))
        if (!isBuild) found.push(...clonesIn(child, laneDir))
    }
    return found
}

function cloneBlockers(dir, label) {
    const env = childEnv()
    // An explicit --git-dir: from a broken clone, git would search upwards and answer for the app
    const git = (...args) =>
        execFileSync('git', [`--git-dir=${join(dir, '.git')}`, `--work-tree=${dir}`, ...args], {
            cwd: dir,
            env,
            encoding: 'utf8',
            maxBuffer: 256 * 1024 * 1024,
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
            // git status says nothing about these: assume-unchanged (lower case) and skip-worktree
            ['hidden from status', /^([a-z]|S) /m.test(git('ls-files', '-v'))],
            // All refs, so that a commit which only a tag or another ref holds counts
            [
                'not pushed',
                git('log', '--exclude=refs/stash', '--all', '--not', '--remotes', '--oneline'),
            ],
            ['stash', git('stash', 'list')],
            // The work of a linked worktree goes with the clone, and it can be anywhere
            ['worktree', git('worktree', 'list', '--porcelain').match(/^worktree /gm).length > 1],
        ]
        return [
            ...checks.filter(([, found]) => found).map(([reason]) => `${reason}: ${label}`),
            ...ignoredWork(git).map(
                path => `${IGNORED_WORK}${join(label === 'tinycld' ? '' : label, path)}`
            ),
        ]
    } catch {
        return [`cannot read: ${label}`]
    }
}

// Git ignores these, but a person or a tool wrote them and no remote has them
function ignoredWork(git) {
    const files = git(
        'ls-files',
        '--others',
        '--ignored',
        '--exclude-standard',
        '-z',
        '--',
        ':(glob)**/.superpowers/**',
        ':(glob)**/docs/superpowers/**',
        ':(glob)**/.env*',
        ':(glob)**/.env*/**',
        ':(exclude,glob)**/node_modules/**'
    ).split('\0')

    const paths = files.flatMap(file => {
        const folder = file.match(/^(?:.*?\/)??(?:\.superpowers|docs\/superpowers)(?=\/)/)
        if (folder) return [folder[0]]
        // A clone below this one is listed by its directory name alone, and has its own checks
        return /(^|\/)\.env[^/]*(\/|$)/.test(file) ? [file] : []
    })
    return [...new Set(paths)]
}

function holds(laneDir, path) {
    // The real paths, so that a link or another letter case does not hide that one is in the other
    const real = item => (existsSync(item) ? realpathSync.native(item) : resolve(item))
    return `${real(path)}${sep}`.startsWith(`${real(laneDir)}${sep}`)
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
        appDir: OWN_APP_DIR,
        print: line => console.log(line),
    })
}
