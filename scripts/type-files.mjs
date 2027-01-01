// The generated type files: what `ferrobase types` needs before it, and what a check needs after it.
//   node scripts/type-files.mjs     writes them, also in a new clone
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const GENERATED_PROJECT = 'tsconfig.ferrobase.json'

// A file in packages/ gives no name below it: `existsSync` of such a path is false
const namesIn = dir => (existsSync(dir) ? readdirSync(dir) : [])

/**
 * Gives each feature the file that its `tsconfig.json` extends and that git ignores. `ferrobase types` writes that file,
 * but in a new clone it stops because the file is not there. So it starts from an empty one.
 */
export function startProjects(appDir) {
    // Also the fixtures with no link: a test can import their source
    const features = namesIn(join(appDir, 'packages'))
    const ofFeatures = features.map(name => `packages/${name}/tests/fixtures/packages`)
    for (const directory of ['packages', 'tests/fixtures/packages', ...ofFeatures]) {
        const packagesDir = join(appDir, directory)
        // Not a glob: it does not go through a link, and the e2e run links the fixture packages
        for (const name of namesIn(packagesDir)) {
            const config = join(packagesDir, name, 'tsconfig.json')
            if (!existsSync(config)) continue
            const file = join(packagesDir, name, GENERATED_PROJECT)
            const isUsed = readFileSync(config, 'utf8').includes(GENERATED_PROJECT)
            if (isUsed && !existsSync(file)) writeFileSync(file, '{}\n')
        }
    }
}

/**
 * The paths of `printed`, the output of `ferrobase types`, that git does not ignore: files that were not current. The
 * command writes them again and passes, so without this a commit with an old file passes too.
 */
export function writtenAgain(appDir, printed) {
    const files = printed.split('\n').filter(line => line !== '')
    return files.filter(file => {
        // The repo of a feature is inside the one of the app, which ignores all of it
        const path = resolve(appDir, file)
        const { status, stderr, error } = spawnSync(
            'git',
            ['check-ignore', '-q', '--', basename(path)],
            { cwd: dirname(path), encoding: 'utf8' }
        )
        if (error) throw error
        if (status > 1) throw new Error(stderr.trim())
        return status === 1
    })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
    startProjects(appDir)
    const ferrobase = resolve(appDir, '../ferrobase/ferrobase')
    const { status, error } = spawnSync(ferrobase, ['types', '--app', '.'], {
        cwd: appDir,
        stdio: 'inherit',
    })
    if (error) console.error(`cannot run ${ferrobase}: ${error.message}`)
    process.exitCode = status ?? 1
}
