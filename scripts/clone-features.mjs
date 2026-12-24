// Clones the branch `v1` of each feature repo into packages/, for the isolation check of CI:
//   node scripts/clone-features.mjs, then node scripts/core-isolation.mjs
// A feature is a public repo of the organization that has a `manifest.ts` on `v1`, so no file lists the features.
// The clones are only for that check. To work on a feature, use `node scripts/lane.mjs add`.
import './node-version.mjs'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildEditorPages } from './build-editor-page.mjs'
import { childEnv, packageDirFor } from './lane.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ORGANIZATION = 'tinycld'
const BRANCH = 'v1'
const PAGE = 100

// Gives the status and the body. A failed read must stop the run: a feature that is not cloned is not checked.
async function readGitHub(path) {
    const token = process.env.GITHUB_TOKEN
    const response = await fetch(`https://api.github.com${path}`, {
        headers: {
            accept: 'application/vnd.github+json',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
    })
    return { status: response.status, body: await response.json() }
}

function gitClone(repo, dir) {
    const url = `https://github.com/${ORGANIZATION}/${repo}.git`
    execFileSync('git', ['clone', '--quiet', '--depth', '1', '--branch', BRANCH, url, dir], {
        env: childEnv(),
        stdio: 'inherit',
    })
}

export async function featureRepos(read = readGitHub) {
    const names = []
    for (let page = 1; ; page++) {
        const path = `/orgs/${ORGANIZATION}/repos?type=public&per_page=${PAGE}&page=${page}`
        const { status, body } = await read(path)
        if (status !== 200) throw new Error(`${path}: status ${status}`)
        names.push(...body.filter(repo => !repo.archived).map(repo => repo.name))
        if (body.length < PAGE) break
    }
    const features = []
    for (const name of names) {
        const path = `/repos/${ORGANIZATION}/${name}/contents/manifest.ts?ref=${BRANCH}`
        const { status } = await read(path)
        if (status === 200) features.push(name)
        // 404 is also the answer for a repo with no branch `v1`
        else if (status !== 404) throw new Error(`${path}: status ${status}`)
    }
    // The check after this one would say `skipped`, and pass
    if (features.length === 0) throw new Error('no feature repo was found')
    return features
}

// Ferrobase reads each manifest of packages/ to print one schema, and it refuses that of the old stack. So a feature
// with no `schema.ts` gets a package with only its name, and the check searches for that name.
function writeNameOnly(target, name) {
    rmSync(target, { recursive: true })
    mkdirSync(target)
    const manifest = {
        name,
        // A ported feature can have this one as a peer, with the range `^1.0.0`. Ferrobase refuses a version outside it.
        version: '1.0.0',
        description: 'A feature that is not ported',
        peerVersions: { ferrobase: '>=0.0.1 <1' },
    }
    writeFileSync(join(target, 'manifest.ts'), `export default ${JSON.stringify(manifest)}\n`)
}

export async function cloneFeatures({
    appDir,
    read,
    clone = gitClone,
    buildPages = buildEditorPages,
    print = console.log,
}) {
    for (const repo of await featureRepos(read)) {
        const name = packageDirFor(repo)
        const dir = `packages/${name}`
        const target = join(appDir, dir)
        // A clone that is there can hold work, and this script can delete a clone
        if (existsSync(target)) throw new Error(`${dir} exists. Run this in a clone of its own.`)
        clone(repo, target)
        // The file that the isolation check reads the collections from. With an old manifest beside it, the clone also
        // stays: Ferrobase then refuses that manifest, and the check fails.
        const hasSchema = existsSync(join(target, 'schema.ts'))
        if (!hasSchema) writeNameOnly(target, name)
        print(`${dir}: ${hasSchema ? 'name and collections' : 'name only, no schema.ts'}`)
    }
    // The install ran before the clones, so it did not build these
    await buildPages(appDir)
}

if (import.meta.main) await cloneFeatures({ appDir: APP_DIR })
