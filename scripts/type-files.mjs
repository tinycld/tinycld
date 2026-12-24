// The generated type files: what `ferrobase types` needs before it, and what a check needs after it.
import { spawnSync } from 'node:child_process'
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

const GENERATED_PROJECT = 'tsconfig.ferrobase.json'

/**
 * Gives each feature the file that its `tsconfig.json` extends and that git ignores. `ferrobase types` writes that file,
 * but in a new clone it stops because the file is not there. So it starts from an empty one.
 */
export function startProjects(appDir) {
    // Not `packages/*/tsconfig.json`: `globSync` does not go through a link, and a fixture package is one
    // A unit test imports the schema of a fixture package from its own place, so each one needs the file there too.
    const configs = globSync(['packages/*', 'tests/fixtures/packages/*'], { cwd: appDir })
        .map(dir => join(dir, 'tsconfig.json'))
        .filter(config => existsSync(join(appDir, config)))
    for (const config of configs) {
        const file = join(appDir, dirname(config), GENERATED_PROJECT)
        const isUsed = readFileSync(join(appDir, config), 'utf8').includes(GENERATED_PROJECT)
        if (isUsed && !existsSync(file)) writeFileSync(file, '{}\n')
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
