// Finds a source of reports that does not fit the schema, and one whose read rule makes each report slow. The server cannot
// do it: code of the server cannot import a schema. It leaves a source of a wrong form out, with a line in the log. It also
// finds a shipped report that the server would leave out, so that the author of a package sees it.
//   node scripts/report-sources.mjs <package>...
//
// It loads the server entry of each package that calls `provideReportSource`, with a `ferrobase:server` that does nothing.
// It loads all packages of the app, because a source can link to one of another package, and shows the problems of the named
// ones.
import { existsSync, globSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { transformSync } from 'esbuild'
import { importedNames, inert } from './server-stub.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPORTS = join(APP_DIR, 'packages/core/server')
const SHARED_URL = pathToFileURL(join(APP_DIR, 'packages/core/shared/')).href
const SERVER_MODULE = 'ferrobase:server'
const PROVIDE = 'provideReportSource'
const PROVIDE_SHIPPED = 'provideShippedReport'

globalThis.reportSourcesServer = inert

const directories = new Map([['core', join(APP_DIR, 'packages/core')]])

/** The path that an import of the server code names: Node knows no import by the name of a package, or with no `.ts`. */
function pathOf(specifier, parentURL) {
    const [, name, rest] = /^@tinycld\/([^/]+)\/(.+)$/.exec(specifier) ?? []
    if (name) return directories.has(name) ? join(directories.get(name), rest) : undefined
    if (!specifier.startsWith('.') || !parentURL?.startsWith('file:')) return
    return resolve(dirname(fileURLToPath(parentURL)), specifier)
}

registerHooks({
    resolve(specifier, context, next) {
        if (specifier === SERVER_MODULE) {
            const names = importedNames(fileURLToPath(context.parentURL), specifier)
            return { url: `${specifier}?${names.join()}`, format: 'module', shortCircuit: true }
        }
        const path = pathOf(specifier, context.parentURL)
        const file =
            path && [`${path}.ts`, `${path}.tsx`, `${path}/index.ts`].find(one => existsSync(one))
        return file
            ? { url: pathToFileURL(file).href, shortCircuit: true }
            : next(specifier, context)
    },
    load(url, context, next) {
        // The check of a definition has syntax that Node cannot strip, such as `constructor(readonly path)`
        if (url.startsWith(SHARED_URL) && url.endsWith('.ts')) {
            const { code } = transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
                loader: 'ts',
                format: 'esm',
            })
            return { source: code, format: 'module', shortCircuit: true }
        }
        const [specifier, names] = url.split('?')
        if (specifier !== SERVER_MODULE) return next(url, context)
        const lines = names
            .split(',')
            .filter(Boolean)
            .map(name => `export const ${name} = globalThis.reportSourcesServer`)
        return { source: lines.join('\n'), format: 'module', shortCircuit: true }
    },
})

const load = path => import(pathToFileURL(path).href)

function namesInServerCode(dir, name) {
    const files = globSync('server/**/*.{ts,js,mjs}', { cwd: dir, exclude: ['**/node_modules'] })
    return files.some(file => readFileSync(join(dir, file), 'utf8').includes(name))
}

/** The problems of the reports that the packages ship: the server leaves each of these out. */
async function shippedReportProblems(shipped, sources, reports) {
    const { shippedParams, shippedProblems } = await load(join(reports, 'shipped-check.ts'))
    const params = shippedParams(shipped)
    return shipped.flatMap(report =>
        shippedProblems(report, sources, params).map(problem => `${report.key}: ${problem}`)
    )
}

/** The schema of each package that has one, by its name, and the built-in one of Ferrobase with the name null. */
async function schemasOf() {
    const { ferrobaseSchema } = await import('@ferrobase/client/schema')
    const schemas = new Map([[null, ferrobaseSchema]])
    for (const [name, dir] of directories) {
        const file = join(dir, 'schema.ts')
        if (existsSync(file)) schemas.set(name, (await load(file)).default)
    }
    return schemas
}

function slowProblems({ slowRule }, collections, schemas, slowRuleOf) {
    const reasons = collections.flatMap(address => {
        const [, pkg = null, collection = address] = /^([^/]+)\/(.+)$/.exec(address) ?? []
        return slowRuleOf(schemas.get(pkg), collection) ?? []
    })
    if (slowRule === undefined) {
        return reasons.map(
            reason =>
                `${reason}, so it runs a subquery for each row that a report reads. See "A read rule that keeps the indexes" in CONVERSION.md, or give the reason for an exception in \`slowRule\``
        )
    }
    return reasons.length > 0 ? [] : ['no read rule of it is slow, so remove `slowRule`']
}

/**
 * Loads the server entry of each package, and gives the problems of the keys. It loads one after the other: only the new
 * keys after a load show which package gives a source.
 */
async function loadEntries(dirs, sourceKeys) {
    const problems = []
    for (const dir of dirs) {
        const name = basename(dir)
        const before = new Set(sourceKeys())
        await load(join(dir, 'server/index.ts'))
        const added = sourceKeys().filter(key => !before.has(key))
        const others = added.filter(key => !key.startsWith(`${name}.`))
        for (const key of others) {
            problems.push(
                `${name}: it gives the source "${key}", and the key of each source of it starts with "${name}."`
            )
        }
        if (others.length === added.length && namesInServerCode(dir, PROVIDE)) {
            problems.push(
                `${name}: its server code names ${PROVIDE}, and the server entry gives no source with the key "${name}.…"`
            )
        }
    }
    return problems
}

/**
 * The problems of the sources of the packages in the directories `dirs`, as one text each. One process can call it one
 * time: core closes the list of the sources when somebody reads it.
 */
export async function sourceProblems(dirs) {
    for (const dir of dirs) directories.set(basename(dir), dir)
    const giving = dirs.filter(
        dir => namesInServerCode(dir, PROVIDE) || namesInServerCode(dir, PROVIDE_SHIPPED)
    )
    if (giving.length === 0) return []
    const reports = join(REPORTS, 'internal/reports')
    const { providedReports, sourceKeys } = await load(join(reports, 'entries.ts'))
    const keyProblems = await loadEntries(giving, sourceKeys)
    const [{ buildSources }, { schemaInfoOf }, { collectionsOf }, slow] = await Promise.all([
        load(join(reports, 'engine/sources/build.ts')),
        load(join(reports, 'engine/sources/schema-info.ts')),
        load(join(reports, 'engine/sources/schema-check.ts')),
        load(join(REPORTS, 'reports/slow-rule.ts')),
    ])
    const schemas = await schemasOf()
    const infos = [...schemas].map(([name, { compiled }]) => schemaInfoOf(name, compiled))
    // `users` also has the fields that the app adds
    const { users } = (await load(join(APP_DIR, 'users.ts'))).default
    infos.push(schemaInfoOf(null, { collections: { users: users.compiled } }))
    const { sources, shipped } = providedReports()
    const built = buildSources(sources, Object.assign({}, ...infos))
    return [
        ...keyProblems,
        ...(await shippedReportProblems(shipped, built.sources, reports)),
        ...sources.flatMap(source => {
            const problems =
                built.problems[source.key] ??
                slowProblems(source, collectionsOf(source), schemas, slow.slowRuleOf)
            return problems.map(problem => `${source.key}: ${problem}`)
        }),
    ]
}

async function main(names) {
    const manifests = globSync('packages/*/manifest.ts', { cwd: APP_DIR })
    const dirs = manifests.map(file => join(APP_DIR, dirname(file)))
    const problems = await sourceProblems(dirs.filter(dir => basename(dir) !== 'core').sort())
    const shown = problems.filter(problem => names.some(name => /^\w+/.exec(problem)?.[0] === name))
    for (const problem of shown) console.log(problem)
    if (shown.length > 0) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    await main(process.argv.slice(2))
}
