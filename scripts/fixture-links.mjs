// The fixture packages stand in for a feature in the specs of core. A link in packages/ changes the set of packages of
// the app for each command, so the links are there only while the e2e run lasts (docs/v1/test-harness.md, "Stub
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
    return readdirSync(join(appDir, 'packages')).filter(name => isFixtureLink(appDir, name))
}

export function removeFixtureLinks(appDir) {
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

/** A `dev` server would record the fixtures in its database, and then stop with `package_removed` without them. */
export function devProblem(appDir) {
    const file = join(appDir, DEV_PID_FILE)
    if (!statOf(file)) return undefined
    const pid = Number(readFileSync(file, 'utf8'))
    if (!Number.isInteger(pid) || pid <= 0 || !runs(pid)) return undefined
    return `a dev server runs on this app (process ${pid}, ${DEV_PID_FILE}). Stop it, or run the specs in another lane.`
}

/** Links each fixture package into packages/, and gives the function that removes the links. */
export async function linkFixtures(appDir) {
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

    removeFixtureLinks(appDir)
    mkdirSync(join(appDir, 'packages'), { recursive: true })
    for (const name of names) {
        symlinkSync(join('..', FIXTURES, name), join(appDir, 'packages', name))
    }
    return async () => removeFixtureLinks(appDir)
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
