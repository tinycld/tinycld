// Fills ../ferrobase/ with the Ferrobase binary and client of the commit in ferrobase-version.json.
// It runs before the first `pnpm install`, so it imports no npm package.
import './node-version.mjs'
import { execFileSync, spawnSync } from 'node:child_process'
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SOURCE_URL = 'https://github.com/nathanstitt/ferrobase.git'
// Marks a directory that this script made, and names the build that it holds
const MARKER = 'commit'

export function readPin(appDir) {
    const file = join(appDir, 'ferrobase-version.json')
    const { commit } = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) {
        throw new Error(
            `${file}: "commit" must be 40 hex characters, not ${JSON.stringify(commit)}`
        )
    }
    return commit
}

// The commit of the build in ../ferrobase (null when there is no complete build), and the commit of the pin
export function ferrobaseCommits(appDir) {
    const dir = ferrobaseDir(appDir)
    const complete = [MARKER, 'ferrobase', 'client'].every(name => existsSync(join(dir, name)))
    return {
        held: complete ? readFileSync(join(dir, MARKER), 'utf8') : null,
        pinned: readPin(appDir),
    }
}

// The commands that use ../ferrobase ask this first: with another build, their results are of the wrong version
export function pinProblem(appDir) {
    const { held, pinned } = ferrobaseCommits(appDir)
    if (held === pinned) return undefined
    return 'The Ferrobase binary is not at the pinned commit. Run `node scripts/get-ferrobase.mjs`.'
}

export async function ensureFerrobase({ appDir, cacheRoot, build }) {
    const dest = ferrobaseDir(appDir)
    // Checked first, so that a directory that stops the script does not cost a build
    if (existsSync(dest) && !existsSync(join(dest, MARKER))) {
        throw new Error(
            `${dest} exists and this script did not make it. Move it away, then run again.`
        )
    }
    const { held, pinned } = ferrobaseCommits(appDir)
    const entry = join(cacheRoot, pinned)

    if (!existsSync(entry)) await fillCache(pinned, entry, build)
    // An unchanged ../ferrobase stays: a dev server of this lane can be using it
    if (held !== pinned) replaceDir(entry, dest)

    return { binary: join(dest, 'ferrobase'), client: join(dest, 'client') }
}

function ferrobaseDir(appDir) {
    return resolve(appDir, '..', 'ferrobase')
}

// The entry appears by one rename, so a failed or interrupted build never looks like a cached one
async function fillCache(commit, entry, build) {
    mkdirSync(dirname(entry), { recursive: true })
    const staging = mkdtempSync(`${entry}.tmp-`)
    try {
        await build(commit, staging)
        for (const name of ['ferrobase', 'client']) {
            if (!existsSync(join(staging, name))) throw new Error(`The build made no ${name}`)
        }
        writeFileSync(join(staging, MARKER), commit)
        renameSync(staging, entry)
    } catch (error) {
        // Another lane can fill the same entry while this one builds; its result is as good
        if (!existsSync(entry)) throw error
    } finally {
        rmSync(staging, { recursive: true, force: true })
    }
}

function replaceDir(from, dest) {
    const staging = mkdtempSync(`${dest}.tmp-`)
    try {
        cpSync(from, staging, { recursive: true })
        rmSync(dest, { recursive: true, force: true })
        renameSync(staging, dest)
    } finally {
        rmSync(staging, { recursive: true, force: true })
    }
}

// Before the build, which would find a missing tool only after minutes
export function checkTools(tools) {
    const missing = tools.filter(
        tool => spawnSync(tool, ['--version'], { stdio: 'ignore' }).error?.code === 'ENOENT'
    )
    if (missing.length > 0) {
        throw new Error(
            `To build Ferrobase from source, install ${missing.join(', ')} (docs/v1/workspace.md, "The version pin").`
        )
    }
}

async function buildFromSource(commit, outDir) {
    checkTools(['git', 'cargo', 'cmake', 'ninja'])
    // Beside the cache entry and not in the system temp directory, which can be too small for a Rust build
    const source = mkdtempSync(`${outDir}.src-`)
    const env = {
        ...process.env,
        CARGO_TARGET_DIR: join(source, 'target'),
        // Without this, a build that finds no Hermes compiler passes, and its binary cannot build a native bundle
        FERROBASE_REQUIRE_HERMESC: '1',
    }
    // The cache key is only the commit, so the caller's shell must not change what goes into the binary
    delete env.FERROBASE_HERMESC
    delete env.RUSTUP_TOOLCHAIN
    const run = (command, args) =>
        execFileSync(command, args, { cwd: source, env, stdio: 'inherit' })
    try {
        // FERROBASE_REPO names a local mirror, which saves the download
        run('git', ['clone', '--no-checkout', process.env.FERROBASE_REPO || SOURCE_URL, source])
        run('git', ['checkout', '--detach', commit])
        run(join(source, 'tools', 'build-hermesc.sh'), [])
        run('cargo', ['build', '--release', '--locked', '-p', 'ferrobase'])
        cpSync(join(source, 'target', 'release', 'ferrobase'), join(outDir, 'ferrobase'))
        cpSync(join(source, 'client'), join(outDir, 'client'), { recursive: true })
    } finally {
        rmSync(source, { recursive: true, force: true })
    }
}

if (import.meta.main) {
    try {
        const { binary } = await ensureFerrobase({
            appDir: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
            cacheRoot: join(homedir(), '.cache', 'tinycld-ferrobase'),
            build: buildFromSource,
        })
        console.log(`Ferrobase is ready: ${binary}`)
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
