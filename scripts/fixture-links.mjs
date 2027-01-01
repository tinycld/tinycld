// The fixture packages stand in for a feature in the specs of core. A link in packages/ changes the set of packages of
// the app for each command, so the links are there only while a run holds them (docs/v1/test-harness.md, "Stub
// packages").
import {
    existsSync,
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

function statOf(path) {
    return lstatSync(path, { throwIfNoEntry: false })
}

function directoriesIn(dir) {
    // Not `lstatSync`: it throws for a path below a file, as a note in packages/ gives
    if (!existsSync(dir)) return []
    return readdirSync(dir, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
}

export const coreFixtureNames = appDir => directoriesIn(join(appDir, FIXTURES))

// A fixture that is linked is no feature: its link is not a place of fixtures
function featureDirs(appDir) {
    const packages = join(appDir, 'packages')
    if (!statOf(packages)) return []
    return readdirSync(packages).filter(name => name !== 'core' && !isFixtureLink(appDir, name))
}

/**
 * Each fixture package by its name, with its directory from the root of the app: those of core and of each feature in
 * packages/. With `features`, only those of these features. It throws when two have one name, or when one of a feature
 * has a name that `pnpm-workspace.yaml` would take into the workspace.
 */
function fixturesOf(appDir, features) {
    const places = (features ?? featureDirs(appDir)).map(name => `packages/${name}/${FIXTURES}`)
    if (features === undefined) places.unshift(FIXTURES)
    const found = new Map()
    for (const place of places) {
        for (const name of directoriesIn(join(appDir, place))) {
            const dir = `${place}/${name}`
            const other = found.get(name)
            if (other) {
                throw new Error(
                    `two fixture packages have the name ${name}: ${other} and ${dir}. Rename one.`
                )
            }
            if (place !== FIXTURES && !name.endsWith('stub')) {
                throw new Error(`${dir}: the name of a fixture package ends with \`stub\``)
            }
            found.set(name, dir)
        }
    }
    return found
}

export const fixtureNames = (appDir, features) => [...fixturesOf(appDir, features).keys()]

const FEATURE_PLACE = new RegExp(`^(?!\\.\\.)[^/]+/${FIXTURES}$`)

// By the target and not by the name: a link of a fixture that is gone must go too, and a clone never goes
function isFixtureLink(appDir, name) {
    const path = join(appDir, 'packages', name)
    if (!statOf(path)?.isSymbolicLink()) return false
    const place = resolve(appDir, 'packages', readlinkSync(path), '..')
    const inPackages = relative(resolve(appDir, 'packages'), place).split(sep).join('/')
    return place === resolve(appDir, FIXTURES) || FEATURE_PLACE.test(inPackages)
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

function link(appDir, features) {
    const problem = devProblem(appDir)
    if (problem) throw new Error(problem)
    const fixtures = fixturesOf(appDir, features)
    const taken = [...fixtures.keys()].find(
        name => statOf(join(appDir, 'packages', name)) && !isFixtureLink(appDir, name)
    )
    if (taken) {
        throw new Error(
            `packages/${taken} is not a link to a fixture, and ${fixtures.get(taken)} has its name. Move it away.`
        )
    }

    removeLinks(appDir)
    for (const [name, dir] of fixtures) {
        const packages = join(appDir, 'packages')
        symlinkSync(relative(packages, join(appDir, dir)), join(packages, name))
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
        /** With `features`, the fixtures of these only. With none, all. */
        link: features => link(appDir, features),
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
export function withFixtures(appDir, use, { isLocked, features } = {}) {
    return throughSignals(async () => {
        let hold
        try {
            hold = holdFixtures(appDir, { isLocked })
            hold.link(features)
            return await use()
        } catch (error) {
            return { status: 'failed', output: error.message }
        } finally {
            hold?.release()
        }
    })
}

// An argument that is no path, such as the title after `-g`, names no spec
const specPaths = args =>
    args.filter(arg => !arg.startsWith('-') && (arg.includes('/') || arg.includes('.spec')))

/** The feature of a path of specs, or undefined for a path of core or the shell. */
function featureOf(path, appDir) {
    const [top, name] = relative(appDir, resolve(appDir, path)).split(sep)
    return top === 'packages' && name !== 'core' ? name : undefined
}

/**
 * If the e2e run with these arguments needs the fixtures of core: all runs but one that names only specs of features.
 */
export function needsFixtures(args, appDir) {
    const paths = specPaths(args)
    return paths.length === 0 || !paths.every(path => featureOf(path, appDir))
}

/**
 * What an e2e run with these arguments links: `features` for `link` of a hold, or undefined for no link. A run of specs
 * of features has only their fixtures, so the app of a feature in its CI has no fixture of core.
 */
export function e2eLinks(args, appDir) {
    if (needsFixtures(args, appDir)) return { features: undefined }
    const features = featuresUnderTest(args, appDir)
    return fixtureNames(appDir, features).length > 0 ? { features } : undefined
}

/** The features whose specs the arguments of an e2e run name. */
export function featuresUnderTest(args, appDir) {
    const names = specPaths(args).flatMap(path => featureOf(path, appDir) ?? [])
    return [...new Set(names)]
}
