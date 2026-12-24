// The types of each fixture package, as of a feature: with only the public modules of core. It runs in a copy of the app,
// because packages/ has no link to a fixture outside an e2e run.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, globSync } from 'node:fs'
import { join } from 'node:path'
import { makeFixtureApp } from '../packages/core/server/internal/scratch-app.ts'
import { FIXTURES } from './link-fixtures.mjs'

/** The errors in the output of `tsc --listFiles`. It prints the path of each file that it read, then the errors. */
export function typeErrors(output, file) {
    const lines = output.split('\n').filter(line => line !== '')
    const errors = lines.filter(line => !line.startsWith('/'))
    // A project with a wrong `include` has no error and no file
    if (!lines.some(line => line.endsWith(`/${file}`))) errors.push(`tsc did not read ${file}`)
    return errors
}

function errorsOf(appDir, name) {
    const app = makeFixtureApp(name)
    try {
        for (const file of globSync('*.d.ts', { cwd: appDir })) {
            copyFileSync(join(appDir, file), join(app.dir, file))
        }
        app.run(['types'])
        const files = ['manifest.ts', 'server/index.ts'].filter(file =>
            existsSync(join(appDir, FIXTURES, name, file))
        )
        return files.flatMap(file => {
            const project = join('packages', name, file, '..')
            const args = ['--noEmit', '--listFiles', '-p', project]
            const { stdout, stderr, status, error } = spawnSync(
                join(appDir, 'node_modules/.bin/tsc'),
                args,
                { cwd: app.dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
            )
            if (error) throw error
            const errors = typeErrors(stdout, `packages/${name}/${file}`)
            if (status !== 0 && errors.length === 0) return [stderr || `tsc: exit code ${status}`]
            return errors
        })
    } finally {
        app.remove()
    }
}

/** The type errors of all the fixture packages. */
export const fixtureTypeErrors = appDir =>
    globSync(`${FIXTURES}/*/manifest.ts`, { cwd: appDir })
        .map(file => file.split('/').at(-2))
        .sort()
        .flatMap(name => errorsOf(appDir, name))
