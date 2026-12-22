// Fills ../ferrobase/ with the Ferrobase binary and client of the commit in ferrobase-version.json.
// It runs before the first `pnpm install`, so it imports only Node built-ins.
import { execFileSync } from 'node:child_process'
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

export async function ensureFerrobase({ appDir, cacheRoot, build }) {
    const commit = readPin(appDir)
    const entry = join(cacheRoot, commit)
    const dest = resolve(appDir, '..', 'ferrobase')
    // Checked first, so that a directory that stops the script does not cost a build
    const held = heldCommit(dest)

    if (!existsSync(entry)) await fillCache(commit, entry, build)
    // An unchanged ../ferrobase stays: a dev server of this lane can be using it
    if (held !== commit) replaceDir(entry, dest)

    return { binary: join(dest, 'ferrobase'), client: join(dest, 'client') }
}

function heldCommit(dest) {
    if (!existsSync(dest)) return null
    const marker = join(dest, MARKER)
    if (!existsSync(marker)) {
        throw new Error(
            `${dest} exists and this script did not make it. Move it away, then run again.`
        )
    }
    return readFileSync(marker, 'utf8')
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

async function buildFromSource(commit, outDir) {
    // Beside the cache entry and not in the system temp directory, which can be too small for a Rust build
    const source = mkdtempSync(`${outDir}.src-`)
    const env = { ...process.env, CARGO_TARGET_DIR: join(source, 'target') }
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
    const { binary } = await ensureFerrobase({
        appDir: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
        cacheRoot: join(homedir(), '.cache', 'tinycld-ferrobase'),
        build: buildFromSource,
    })
    console.log(`Ferrobase is ready: ${binary}`)
}
