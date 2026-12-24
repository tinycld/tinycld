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
} from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { runs, takeLock, throughSignals } from './clone-lock.mjs'

const FIXTURES = 'tests/fixtures/packages'

/** The process id of a running `pnpm run dev`: `scripts/dev.mjs` writes it. */
export const DEV_PID_FILE = '.ferrobase/dev.pid'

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

/** A `dev` server would record the fixtures in its database, and then stop with `package_removed` without them. */
export function devProblem(appDir) {
    const file = join(appDir, DEV_PID_FILE)
    if (!statOf(file)) return undefined
    // A file of a process that is gone does not count
    const pid = Number(readFileSync(file, 'utf8'))
    if (!Number.isInteger(pid) || pid <= 0 || !runs(pid)) return undefined
    return `a dev server runs on this app (process ${pid}, ${DEV_PID_FILE}). Stop the dev server, or run this in another lane.`
}

/** Why a build that did not link the fixtures itself must not start: it would hold them. */
export function linksProblem(appDir) {
    const [name] = linkedFixtures(appDir)
    if (name === undefined) return undefined
    return `packages/${name} is a link to a fixture package, so a build would hold it. An e2e run or a check uses it, or one was killed. With no run, delete the links in packages/.`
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
 * Takes the lock of the clone for the fixture packages, and removes the links of a run that was killed. A caller that
 * holds the lock already says `isLocked`. `afterUnlink` runs after links that this holder removes: the files that
 * `ferrobase types` wrote with them are old. `release` gives false when `afterUnlink` did.
 */
export function holdFixtures(appDir, { afterUnlink, isLocked = false } = {}) {
    const release = isLocked ? () => {} : takeLock(appDir)
    let isReady = false
    try {
        mkdirSync(join(appDir, 'packages'), { recursive: true })
        removeLinks(appDir)
        isReady = true
    } finally {
        if (!isReady) release()
    }

    const unlink = () => {
        if (linkedFixtures(appDir).length === 0) return true
        removeLinks(appDir)
        return afterUnlink?.() !== false
    }
    return {
        link: () => link(appDir),
        unlink,
        release() {
            try {
                return unlink()
            } finally {
                release()
            }
        },
    }
}

/**
 * Holds and links the fixtures for `use`, and gives its outcome: a failed one with the reason when it cannot. A signal
 * ends this process only after the links are gone.
 */
export function withFixtures(appDir, use, { isLocked } = {}) {
    return throughSignals(async () => {
        let hold
        try {
            hold = holdFixtures(appDir, { isLocked })
            hold.link()
            return await use()
        } catch (error) {
            return { status: 'failed', output: error.message }
        } finally {
            hold?.release()
        }
    })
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
