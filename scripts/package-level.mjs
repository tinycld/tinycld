// A read rule with no term for the level `none` gives the rows of a package to a user who has no access to it. This
// loads the schema of each feature and of each fixture package of core, and looks at each read rule.
//   node scripts/package-level.mjs [<package>...]
// A rule passes when it refuses everybody, or when `mayReadPackage` with the name of the package is a part of its `and`.
// `schema/read-exceptions.json` of a package names the other collections, each with a reason:
//   "branch": the term is in one branch of an `or`, as for a public link
//   "none": the rule has no term
import './node-version.mjs'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { createServer } from 'vite'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PLACES = ['packages', 'tests/fixtures/packages']
const EXCEPTIONS = 'schema/read-exceptions.json'
const KINDS = ['branch', 'none']

/** Is the term a part of the `and` of the rule: it refuses each user whom the term refuses. */
const isRequired = (rule, term) =>
    isDeepStrictEqual(rule, term) || (rule._and ?? []).some(part => isRequired(part, term))

/** Is the term in the rule, and not under a `not`. */
const isPresent = (rule, term) =>
    isDeepStrictEqual(rule, term) ||
    [...(rule._and ?? []), ...(rule._or ?? [])].some(part => isPresent(part, term))

function exceptionProblem(entry, rule, term) {
    if (!KINDS.includes(entry?.kind) || !entry.reason?.trim()) {
        return `needs a "kind" (${KINDS.join(' or ')}) and a "reason"`
    }
    if (rule === undefined) return 'names no collection of the schema'
    if (rule === null || isRequired(rule, term)) return 'is not needed: remove it'
    if (entry.kind === 'branch' && !isPresent(rule, term)) {
        return 'is "branch", and the rule does not have the term with the name of the package'
    }
    return null
}

/** `collections` is `compiled.collections` of a schema, and `term` is the compiled `mayReadPackage` of the package. */
export function ruleProblems(collections, exceptions, term) {
    const read = name =>
        Object.hasOwn(collections, name) ? collections[name].rules.read : undefined
    const open = Object.keys(collections).filter(
        name =>
            !Object.hasOwn(exceptions, name) && read(name) !== null && !isRequired(read(name), term)
    )
    const stale = Object.entries(exceptions).flatMap(([name, entry]) => {
        const problem = exceptionProblem(entry, read(name), term)
        return problem ? [`${EXCEPTIONS}: "${name}" ${problem}`] : []
    })
    return [
        ...open.map(name => `schema.ts: the read rule of "${name}" has no mayReadPackage`),
        ...stale,
    ]
}

/** The directory of each package with a schema, one time: a link of a fixture in packages/ is the fixture. */
function packageDirs(appDir) {
    const dirs = PLACES.flatMap(place => {
        const path = join(appDir, place)
        if (!existsSync(path)) return []
        return readdirSync(path)
            .filter(name => name !== 'core' && existsSync(join(path, name, 'schema.ts')))
            .map(name => join(path, name))
    })
    return [...new Map(dirs.map(dir => [realpathSync(dir), dir])).values()]
}

/** The problems of the packages of the app at `appDir`, or only of those in `names`. */
export async function packageLevelProblems(appDir, names = []) {
    const server = await createServer({
        configFile: false,
        root: APP_DIR,
        server: { middlewareMode: true, hmr: false, ws: false, watch: null },
        optimizeDeps: { noDiscovery: true },
        logLevel: 'error',
    })
    try {
        const load = path => server.ssrLoadModule(path)
        const helper = await load(join(APP_DIR, 'packages/core/schema/package-level.ts'))
        const client = await load('@ferrobase/client/schema')
        // Compiled by the same code as the rules, so the helper can change with no change here
        const termOf = name =>
            client.defineSchema({
                rows: client.collection({
                    fields: {},
                    rules: { read: () => helper.mayReadPackage(name) },
                }),
            }).compiled.collections.rows.rules.read
        const problems = []
        for (const dir of packageDirs(appDir)) {
            const { name } = (await load(join(dir, 'manifest.ts'))).default
            if (names.length > 0 && !names.includes(name)) continue
            const { compiled } = (await load(join(dir, 'schema.ts'))).default
            const file = join(dir, EXCEPTIONS)
            const exceptions = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
            const found = ruleProblems(compiled.collections, exceptions, termOf(name))
            problems.push(...found.map(problem => `${name}: ${problem}`))
        }
        return problems
    } finally {
        await server.close()
    }
}

if (import.meta.main) {
    const problems = await packageLevelProblems(APP_DIR, process.argv.slice(2))
    if (problems.length > 0) {
        console.log(
            [...problems, 'The term and the exceptions: "Package access" in CONVERSION.md'].join(
                '\n'
            )
        )
        process.exitCode = 1
    }
}
