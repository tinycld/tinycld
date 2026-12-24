// The fixture packages stand in for a feature in the specs of core. A link in packages/ changes the set of packages of
// the app for each command, so the links are there only while a run holds them (docs/v1/test-harness.md, "Stub
// packages").
import {
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { setImmediate } from 'node:timers/promises'

const FIXTURES = 'tests/fixtures/packages'

/** The process id of a running `pnpm run dev`: `scripts/dev.mjs` writes it. */
export const DEV_PID_FILE = '.ferrobase/dev.pid'

/** The process id of the run that holds the fixtures: an e2e run, or the step of `check` that links them. */
export const HOLDER_FILE = '.ferrobase/fixtures.pid'

export function fixtureNames(appDir) {
    return readdirSync(join(appDir, FIXTURES), { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
}

function statOf(path) {
    return lstatSync(path, { throwIfNoEntry: false })
}

// By the target and not by the name: a link of a fixture that is gone must go too, and a clone never goes
function isFixtureLink(appDir, name) {
    const path = join(appDir, 'packages', name)
    if (!statOf(path)?.isSymbolicLink()) return false
    const target = resolve(appDir, 'packages', readlinkSync(path))
    return resolve(target, '..') === resolve(appDir, FIXTURES)
}

export function linkedFixtures(appDir) {
    if (!statOf(join(appDir, 'packages'))) return []
    return readdirSync(join(appDir, 'packages')).filter(name => isFixtureLink(appDir, name))
}

function removeLinks(appDir) {
    // Not recursive: it must never delete through a link
    for (const name of linkedFixtures(appDir)) rmSync(join(appDir, 'packages', name))
}

function runs(pid) {
    try {
        process.kill(pid, 0)
        return true
    } catch (error) {
        // A process of another user is there, but takes no signal
        return error.code === 'EPERM'
    }
}

/** The process id in a pid file, when that process runs. A file of a process that is gone does not count. */
function livePid(appDir, path) {
    const file = join(appDir, path)
    if (!statOf(file)) return undefined
    const pid = Number(readFileSync(file, 'utf8'))
    return Number.isInteger(pid) && pid > 0 && runs(pid) ? pid : undefined
}

/** A `dev` server would record the fixtures in its database, and then stop with `package_removed` without them. */
export function devProblem(appDir) {
    const pid = livePid(appDir, DEV_PID_FILE)
    if (pid === undefined) return undefined
    return `a dev server runs on this app (process ${pid}, ${DEV_PID_FILE}). Stop it, or run the specs in another lane.`
}

/** Why another run must not start: two runs would remove the links of each other, and share `../build`. */
export function holderProblem(appDir) {
    const pid = livePid(appDir, HOLDER_FILE)
    if (pid === undefined) return undefined
    return `an e2e run or a check holds the fixture packages of this app (process ${pid}, ${HOLDER_FILE}). Wait for its end, or run in another lane.`
}

/** Why a build that did not link the fixtures itself must not start: it would hold them. */
export function linksProblem(appDir) {
    const [name] = linkedFixtures(appDir)
    if (name === undefined) return undefined
    return `packages/${name} is a link to a fixture package, so a build would hold it. An e2e run or a check uses it, or one was killed. With no run, delete the links in packages/.`
}

function takeHolderFile(appDir) {
    const file = join(appDir, HOLDER_FILE)
    mkdirSync(dirname(file), { recursive: true })
    const write = () => writeFileSync(file, `${process.pid}\n`, { flag: 'wx' })
    try {
        write()
    } catch (error) {
        if (error.code !== 'EEXIST') throw error
        const problem = holderProblem(appDir)
        if (problem) throw new Error(problem)
        // The holder is gone. `wx` still refuses when another run takes its place first.
        rmSync(file, { force: true })
        write()
    }
}

function link(appDir) {
    const problem = devProblem(appDir)
    if (problem) throw new Error(problem)
    const names = fixtureNames(appDir)
    const taken = names.find(
        name => statOf(join(appDir, 'packages', name)) && !isFixtureLink(appDir, name)
    )
    if (taken) {
        throw new Error(
            `packages/${taken} is not a link to a fixture, and ${FIXTURES}/${taken} has its name. Move it away.`
        )
    }

    removeLinks(appDir)
    for (const name of names) {
        symlinkSync(join('..', FIXTURES, name), join(appDir, 'packages', name))
    }
}

/**
 * Makes this process the one holder of the fixture packages of the app, and removes the links of a run that was killed.
 * `afterUnlink` runs after links that this holder removes: the files that `ferrobase types` wrote with them are old.
 */
export function holdFixtures(appDir, { afterUnlink } = {}) {
    takeHolderFile(appDir)
    mkdirSync(join(appDir, 'packages'), { recursive: true })
    removeLinks(appDir)

    const unlink = () => {
        if (linkedFixtures(appDir).length === 0) return
        removeLinks(appDir)
        afterUnlink?.()
    }
    return {
        link: () => link(appDir),
        unlink,
        release() {
            try {
                unlink()
            } finally {
                const file = join(appDir, HOLDER_FILE)
                if (statOf(file) && readFileSync(file, 'utf8') === `${process.pid}\n`) rmSync(file)
            }
        },
    }
}

/**
 * Holds and links the fixtures for `use`, and gives its outcome: a failed one with the reason when it cannot. A signal
 * must not end this process before the links are gone; `spawnSync` hands it over after the command.
 */
export async function withFixtures(appDir, use) {
    let signal
    const stop = received => {
        signal = received
    }
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
    for (const name of signals) process.on(name, stop)
    let hold
    try {
        hold = holdFixtures(appDir)
        hold.link()
        return await use()
    } catch (error) {
        return { status: 'failed', output: error.message }
    } finally {
        hold?.release()
        // A signal that waits arrives now, while the handler is still there
        await setImmediate()
        for (const name of signals) process.off(name, stop)
        if (signal) process.kill(process.pid, signal)
    }
}

/**
 * If the e2e run with these arguments needs the fixtures: all runs but one that names only specs of features. An
 * argument that is no path, such as the title after `-g`, names no spec.
 */
export function needsFixtures(args, appDir) {
    const paths = args.filter(
        arg => !arg.startsWith('-') && (arg.includes('/') || arg.includes('.spec'))
    )
    const isFeature = path => {
        const [top, name] = relative(appDir, resolve(appDir, path)).split(sep)
        return top === 'packages' && name !== undefined && name !== 'core'
    }
    return paths.length === 0 || !paths.every(isFeature)
}
