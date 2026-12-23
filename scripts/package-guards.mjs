// A collection that a package forgets to give to `guardPackageWrites` is open to a user with read-only access. This
// loads the built server code of each package with a `ferrobase:server` that records the guards. Then it runs each guard
// for a user with read-only access. A guard counts only when it refuses that user, so the form of the call has no effect.
//   node scripts/package-guards.mjs <package>...
// It reads `../build`: run `ferrobase build` first.
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'
import { collectionsOf } from './core-isolation.mjs'

const BUILD_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../build')
const SERVER_MODULE = /^ferrobase:server\/([a-z0-9_-]+)$/
const OPERATIONS = ['create', 'update', 'delete']
const READER = 'the-reader'

// By the name of the package, then by the collection and the operation
const recorded = new Map()

// Takes each other call that registers something while the module loads. `then` is absent, so an `await` of it ends.
const inert = new Proxy(() => {}, {
    get: (_, key) => (key === 'then' ? undefined : inert),
    apply: () => inert,
})

function exportOf(pkg, name) {
    if (name === 'reject') {
        return (code, message) => Object.assign(new Error(message), { code })
    }
    if (name !== 'hooks') return inert
    const guard = (address, operation, run) => {
        const guards = recorded.get(pkg) ?? new Map()
        recorded.set(pkg, guards)
        const key = `${address} ${operation}`
        guards.set(key, [...(guards.get(key) ?? []), run])
    }
    return new Proxy({}, { get: (_, key) => (key === 'guard' ? guard : inert) })
}
globalThis.ferrobaseServerExport = exportOf

/** The names that a module imports from `specifier`: an ES module must have each one as an export. */
function importedNames(file, specifier) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
    return source.statements
        .filter(ts.isImportDeclaration)
        .filter(({ moduleSpecifier }) => moduleSpecifier.text === specifier)
        .flatMap(({ importClause }) => importClause?.namedBindings?.elements ?? [])
        .map(element => (element.propertyName ?? element.name).text)
}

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

/** A guard that reads more than the user and the level can depend on it, so it does not count. */
const strict = (name, fields) =>
    new Proxy(fields, {
        get(_, key) {
            if (Object.hasOwn(fields, key)) return fields[key]
            throw new Error(`the guard reads ${String(key)} of ${name}`)
        },
    })

async function refusesReader(run, pkg) {
    const db = {
        get: async (address, id) =>
            address === 'users' && id === READER ? { id, role: 'member', disabled: false } : null,
        find: async (address, { where }) =>
            address === 'core/org_pkg_access' && where.user._eq === READER && where.pkg._eq === pkg
                ? [{ access: 'readonly' }]
                : [],
    }
    try {
        await run(strict('its context', { user: strict('the user', { id: READER }), db }))
        return false
    } catch (error) {
        return error?.code === 'package_read_only'
    }
}

async function isGuarded(address, pkg) {
    for (const operation of OPERATIONS) {
        const guards = recorded.get(pkg)?.get(`${address} ${operation}`) ?? []
        const refusals = await Promise.all(guards.map(run => refusesReader(run, pkg)))
        if (!refusals.includes(true)) return false
    }
    return true
}

function problemOf(address, hasGuard, reasons) {
    const isException = Object.hasOwn(reasons, address)
    if (hasGuard) {
        return isException && 'it has a guard, so remove it from unguardedCollections'
    }
    if (!isException) {
        return 'a user with read-only access can write in it. Give it to guardPackageWrites, or to unguardedCollections with a reason'
    }
    const reason = reasons[address]
    const hasReason = typeof reason === 'string' && reason.trim() !== ''
    return !hasReason && 'unguardedCollections has no reason for it'
}

/** `entry` is the built server module of the package. It is absent for a package with no server code. */
export async function guardProblems({ name, collections, entry }) {
    recorded.delete(name)
    const module = entry === undefined ? {} : await import(pathToFileURL(entry).href)
    const { unguardedCollections: reasons = {} } = module
    const addresses = collections.map(collection => `${name}/${collection}`)
    const problems = []
    for (const address of addresses) {
        const problem = problemOf(address, await isGuarded(address, name), reasons)
        if (problem) problems.push(`${address}: ${problem}`)
    }
    for (const address of Object.keys(reasons)) {
        if (addresses.includes(address)) continue
        problems.push(`${address}: unguardedCollections names it, and the schema does not have it`)
    }
    return problems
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
        })
        for (const problem of problems) console.log(problem)
        if (problems.length > 0) process.exitCode = 1
    }
}

// With `await`, a guard that never ends makes Node exit with an error
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    await main(process.argv.slice(2))
}
