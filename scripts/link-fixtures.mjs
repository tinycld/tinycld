// The fixture packages of an e2e run: a link in packages/ to each directory of tests/fixtures/packages/. The specs of core
// need them, because core alone has no feature.
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readlinkSync, symlinkSync, unlinkSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { refuseOtherE2eRun } from './e2e-lock.mjs'

export const FIXTURES = 'tests/fixtures/packages'

function linksIn(appDir) {
    const packages = join(appDir, 'packages')
    return readdirSync(packages)
        .map(name => join(packages, name))
        .filter(path => {
            if (!lstatSync(path).isSymbolicLink()) return false
            const target = resolve(packages, readlinkSync(path))
            return target.startsWith(join(appDir, FIXTURES) + sep)
        })
}

/** Removes each link that goes to a fixture package, also one that a stopped run left. A clone or another link stays. */
export function unlinkFixtures(appDir) {
    for (const path of linksIn(appDir)) unlinkSync(path)
}

/**
 * Before a build: removes the links that a killed e2e run left, because git does not show them and the build would take
 * the packages. Throws while an e2e run or a dev server uses them. It gives true when it removed one: the type files then
 * name a package that is gone.
 */
export function clearFixtures(appDir) {
    refuseOtherE2eRun(appDir)
    if (linksIn(appDir).length === 0) return false
    const dev = devServerOf(appDir)
    if (dev !== undefined) {
        throw new Error(
            `packages/ has packages of the tests, which a stopped e2e run left, and the process ${dev} is \`ferrobase dev\` on this app. Stop it, then start this command again.`
        )
    }
    unlinkFixtures(appDir)
    return true
}

/** Links the fixture packages, and gives their names. */
export function linkFixtures(appDir) {
    unlinkFixtures(appDir)
    const fixtures = join(appDir, FIXTURES)
    const names = readdirSync(fixtures).filter(name =>
        existsSync(join(fixtures, name, 'manifest.ts'))
    )
    const inWorkspace = names.filter(name => !name.endsWith('stub'))
    if (inWorkspace.length > 0) {
        throw new Error(
            `The name of a fixture package must end in "stub", so that pnpm-workspace.yaml leaves it out: ${inWorkspace.join(', ')}`
        )
    }
    const taken = names.filter(name => existsSync(join(appDir, 'packages', name)))
    if (taken.length > 0) {
        throw new Error(`packages/ has a package with the name of a fixture: ${taken.join(', ')}`)
    }
    for (const name of names) {
        const path = join(appDir, 'packages', name)
        symlinkSync(relative(dirname(path), join(fixtures, name)), path)
    }
    return names
}

/** Whether a run with these arguments of Playwright has a spec of core. With no file, it has each spec. */
export function needsFixtures(args) {
    const files = args.filter(arg => !arg.startsWith('-') && /\.spec\.ts(:\d+)*$|\//.test(arg))
    return files.length === 0 || files.some(file => !/(^|\/)packages\/(?!core\/)/.test(file))
}

const DEV_SERVER = /^\s*(\d+)\s.*\bferrobase\s+dev\s(?:.*\s)?--app[ =](\S+)/

/** Each `ferrobase dev` in the output of `ps`, with the app that its arguments name. */
export function devServersIn(processes) {
    return processes.split('\n').flatMap(line => {
        const [, pid, app] = line.match(DEV_SERVER) ?? []
        return pid === undefined ? [] : [{ pid, app }]
    })
}

function directoryOf(pid) {
    // Linux has it as a link, and macOS has no /proc
    if (existsSync(`/proc/${pid}/cwd`)) return readlinkSync(`/proc/${pid}/cwd`)
    const { stdout = '' } = spawnSync('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'], {
        encoding: 'utf8',
    })
    return stdout.match(/^n(.*)$/m)?.[1]
}

/**
 * The id of a `ferrobase dev` on this app. It takes a new link at once, and its database then names the fixtures: when the
 * links are gone, it does not start again on that database.
 */
export function devServerOf(appDir) {
    const { stdout, error } = spawnSync('ps', ['-Ao', 'pid=,args='], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    })
    if (error) throw error
    return devServersIn(stdout).find(({ pid, app }) => {
        const from = app.startsWith('/') ? '/' : directoryOf(pid)
        return from !== undefined && resolve(from, app) === resolve(appDir)
    })?.pid
}
