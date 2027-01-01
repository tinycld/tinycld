// A collection that a package forgets to give to `guardPackageWrites` is open to a user with read-only access. This
// loads the built server code of each package with a `ferrobase:server` that records the guards. Then it runs each guard
// for a user with read-only access. A guard counts only when it refuses that user, so the form of the call has no effect.
//   node scripts/package-guards.mjs <package>...
// It reads the build of `check` and `e2e` (scripts/out-dirs.mjs), so run one of them first.
//
// A guard also does not count when it can depend on something: it reads more than the user and the level, or the server
// code read a setting before it made the guard. No value for the settings would do in place of that last rule: a
// condition such as `mode !== 'open'` is true for each value that this script could invent.
// It cannot see a condition on `process.env`, on the clock or on a global value, nor a guard of the package itself that
// reads a variable of its module.
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { collectionsOf } from './core-isolation.mjs'
import { outDirsOf } from './out-dirs.mjs'
import { hasSlot } from './package-terms.mjs'
import { importedNames, inert } from './server-stub.mjs'

const SLOT = 'core.guestShares'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BUILD_DIR = resolve(APP_DIR, outDirsOf(APP_DIR).build)
const SERVER_MODULE = /^ferrobase:server\/([a-z0-9_-]+)$/
const OPERATIONS = ['create', 'update', 'delete']
const READER = 'the-reader'
// They only register, so they tell the module nothing. Each other export of `ferrobase:server` can give a value.
const REGISTER = new Set([
    ...['hooks', 'jobs', 'cron', 'routes', 'rpc', 'channels', 'listeners', 'registries'],
    '__registerSeed',
])

// By the name of the package: its guards, and if its module read a value
const recorded = new Map()

function recordOf(pkg) {
    const record = recorded.get(pkg) ?? { guards: [], hasRead: false }
    recorded.set(pkg, record)
    return record
}

// The guard that runs now, if there is one
let running

/** For a guard that looks at what it can depend on. The mark stays when the guard catches the error. */
function refuseLook(what) {
    running.hasLooked = true
    throw new Error(`the guard looks at ${what}`)
}

function readerOf(pkg, name) {
    const read = () => {
        if (running) refuseLook(name)
        recordOf(pkg).hasRead = true
        return inert
    }
    return new Proxy(() => {}, { get: read, apply: read })
}

function exportOf(pkg, name) {
    if (name === 'reject') {
        return (code, message) => Object.assign(new Error(message), { code })
    }
    if (!REGISTER.has(name)) return readerOf(pkg, name)
    if (name !== 'hooks') return inert
    const guard = (address, operation, run) => {
        const { guards, hasRead } = recordOf(pkg)
        guards.push({ address, operation, run, isLate: hasRead })
    }
    return new Proxy({}, { get: (_, key) => (key === 'guard' ? guard : inert) })
}
globalThis.ferrobaseServerExport = exportOf

registerHooks({
    resolve(specifier, context, next) {
        if (!SERVER_MODULE.test(specifier)) return next(specifier, context)
        const names = importedNames(fileURLToPath(context.parentURL), specifier)
        return { url: `${specifier}?${names.join()}`, format: 'module', shortCircuit: true }
    },
    load(url, context, next) {
        const [specifier, names] = url.split('?')
        const pkg = SERVER_MODULE.exec(specifier)?.[1]
        if (pkg === undefined) return next(url, context)
        const lines = names
            .split(',')
            .filter(Boolean)
            .map(name => `export const ${name} = ferrobaseServerExport('${pkg}', '${name}')`)
        return { source: lines.join('\n'), format: 'module', shortCircuit: true }
    },
})

/** It has only `fields`, and it refuses each other look, also at the list of its keys. */
function strict(name, fields) {
    const refuse = () => refuseLook(name)
    return new Proxy(fields, {
        get: (_, key) => (Object.hasOwn(fields, key) ? fields[key] : refuse()),
        has: refuse,
        ownKeys: refuse,
        getOwnPropertyDescriptor: refuse,
    })
}

/** What `packageAccessOf` reads, for a member with the level `readonly`. */
const readerDb = pkg => ({
    get: async (address, id) => {
        if (address !== 'users' || id !== READER) refuseLook(address)
        return { id, role: 'member', disabled: false }
    },
    find: async (address, { where }) => {
        const isLevel = address === 'core/org_pkg_access'
        if (!isLevel || where.user._eq !== READER || where.pkg._eq !== pkg) refuseLook(address)
        return [{ access: 'readonly' }]
    },
})

async function refusesReader(run, pkg) {
    const user = strict('the user', { id: READER })
    const context = strict('the write', { user, db: strict('the database', readerDb(pkg)) })
    const probe = { hasLooked: false }
    running = probe
    try {
        await run(context)
        return false
    } catch (error) {
        return error?.code === 'package_read_only' && !probe.hasLooked
    } finally {
        running = undefined
    }
}

const GUEST = 'the-guest'

/** A guest with no row, and a database with nothing else in it. */
const emptyDb = {
    get: async address => (address === 'users' ? { role: 'guest', disabled: false } : null),
    getMany: async () => [],
    find: async () => [],
    aggregate: async () => [],
}

/** Each field is the id of the guest, so that a function that trusts a field of the row says so. */
const probeRow = isThere => {
    const field = { value: GUEST, configurable: true, enumerable: true, writable: true }
    const getOwnPropertyDescriptor = () => (isThere ? field : undefined)
    const traps = { get: () => GUEST, has: () => isThere, getOwnPropertyDescriptor }
    return new Proxy({ id: GUEST }, traps)
}

/** The answer of the guard for the guest and one row: `undefined` when it lets the write pass. */
async function refusalOf({ run, operation }, row) {
    const values = { create: row, update: {}, delete: null }[operation]
    const old = operation === 'create' ? null : row
    try {
        await run({ user: { id: GUEST }, db: emptyDb, values, old })
    } catch (error) {
        return error
    }
}

/** What is wrong with a share function of this guard, if something is: with no data, nothing is shared. */
async function shareFault(guard) {
    const { operation } = guard
    const permits = `its share function of ${operation} permits a guest with no share`
    const error = await refusalOf(guard, probeRow(true))
    if (error === undefined) return permits
    if (error.code !== 'package_no_access') {
        return `its share function of ${operation} fails over an empty database: ${error.message}`
    }
    // For a function that asks if a field is there: with almost no field, then with fields that `in` does not see. A
    // failure here also refuses
    for (const row of [{ id: GUEST }, probeRow(false)]) {
        if ((await refusalOf(guard, row)) === undefined) return permits
    }
}

async function shareProblems(name, hasShareSlot) {
    const shares = recordOf(name).guards.filter(guard => guard.run.hasShare)
    const problems = []
    for (const guard of shares) {
        const fault = await shareFault(guard)
        if (fault) problems.push(`${guard.address}: ${fault}`)
    }
    if (shares.length > 0 && !hasShareSlot) {
        problems.push(
            `${name}: it gives ofShares to guardPackageWrites, and its manifest gives nothing to the slot '${SLOT}'. The app would stay closed to a guest`
        )
    }
    if (shares.length === 0 && hasShareSlot) {
        problems.push(
            `${name}: its manifest gives to the slot '${SLOT}', and it gives no ofShares to guardPackageWrites. A guest would see an app with nothing to do`
        )
    }
    return problems
}

/** `open` for a collection that a user with read-only access can write in. */
async function stateOf(address, pkg) {
    const refusing = []
    // One after the other: `running` holds one
    for (const guard of recordOf(pkg).guards) {
        if (guard.address === address && (await refusesReader(guard.run, pkg))) refusing.push(guard)
    }
    const covers = guards =>
        OPERATIONS.every(operation => guards.some(guard => guard.operation === operation))
    if (covers(refusing.filter(guard => !guard.isLate))) return 'guarded'
    return covers(refusing) ? 'late' : 'open'
}

function problemOf(address, state, reasons) {
    const isException = Object.hasOwn(reasons, address)
    if (isException && state !== 'open') {
        return 'it has a guard, so remove it from unguardedCollections'
    }
    if (state === 'guarded') return
    if (state === 'late') {
        return 'its guard comes after the server code reads a setting, so it can depend on the setting. Call guardPackageWrites before that, in a file that the server entry imports first'
    }
    if (!isException) {
        return 'a user with read-only access can write in it. Give it to guardPackageWrites, or to unguardedCollections with a reason'
    }
    const reason = reasons[address]
    const hasReason = typeof reason === 'string' && reason.trim() !== ''
    return !hasReason && 'unguardedCollections has no reason for it'
}

/** `entry` is the built server module of the package. It is absent for a package with no server code. */
export async function guardProblems({ name, collections, entry, hasShareSlot = false }) {
    recorded.delete(name)
    const module = entry === undefined ? {} : await import(pathToFileURL(entry).href)
    const { unguardedCollections: reasons = {} } = module
    const addresses = collections.map(collection => `${name}/${collection}`)
    const problems = []
    for (const address of addresses) {
        const problem = problemOf(address, await stateOf(address, name), reasons)
        if (problem) problems.push(`${address}: ${problem}`)
    }
    for (const address of Object.keys(reasons)) {
        if (addresses.includes(address)) continue
        problems.push(`${address}: unguardedCollections names it, and the schema does not have it`)
    }
    return [...problems, ...(await shareProblems(name, hasShareSlot))]
}

async function main(names) {
    const buildFile = join(BUILD_DIR, 'build.json')
    if (!existsSync(buildFile)) throw new Error(`no build in ${BUILD_DIR}: run ferrobase build`)
    const { server } = JSON.parse(readFileSync(buildFile, 'utf8'))
    for (const name of names) {
        const built = server.packages.find(pkg => pkg.name === name)
        const problems = await guardProblems({
            name,
            collections: collectionsOf(name),
            entry: built && join(BUILD_DIR, built.entry),
            hasShareSlot: hasSlot(join(APP_DIR, 'packages', name), SLOT),
        })
        for (const problem of problems) console.log(problem)
        if (problems.length > 0) process.exitCode = 1
    }
}

// With `await`, a guard that never ends makes Node exit with an error
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    await main(process.argv.slice(2))
}
