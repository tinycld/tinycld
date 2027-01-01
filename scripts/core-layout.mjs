// The checks that hold the layout of packages/core/ and the border between client and server code, in core, in the shell
// and in each feature of packages/. `pnpm run check` runs them. The rules are in docs/v1/core-layout.md.
import './node-version.mjs'
import { existsSync, globSync, readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { coreTexts, missingTexts, moduleTexts, parse } from './rewrite-core-imports.mjs'

const CORE = 'packages/core/'
const NAME = '@tinycld/core/'
const LAYOUT = 'docs/v1/core-layout.md'
const TESTING_TEXTS = 'scripts/import-texts-testing.txt'
const MISSING_TEXTS = 'scripts/import-texts-missing/*.txt'

const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/
// `ferrobase types` writes these. `ferrobase-rpc.ts` imports the types of the server functions for the client, and
// `ferrobase-slots.ts` the types and the entries of the client slots, also those of a peer.
const GENERATED =
    /^packages\/[^/]+\/(ferrobase-(rpc|slots)\.ts|server\/(ferrobase-[\w.-]+|tsconfig\.json))$/
// Ferrobase reads the first line at these paths. Only Node loads the files of the second line.
const FIXED = [
    /^(manifest\.ts|schema\.ts|seed\.ts|package\.json|(help|migrations|schema|seed-assets)\/.+)$/,
    /^((e2e-[\w-]+|playwright-config|server-test-helpers|vitest-config)\.ts|(scripts|exports)\/.+)$/,
]
const SERVER_ENTRIES = new Set(['server/index.ts', 'server/rpc.ts'])
const KINDS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']
const ENDS = ['', '.web', '.native', '.android', '.ios'].flatMap(platform =>
    KINDS.map(kind => `${platform}.${kind}`)
)
const ALL_ENDS = ['', ...ENDS, ...ENDS.map(end => `/index${end}`)]

const SERVER_MODULE = 'ferrobase:server'
// `react`, `react-native`, `@tanstack/react-query`, `@ferrobase/client/react`, `lucide-react-native`, `one`
const VIEW_MODULE = /(^|[/-])react([/-]|$)|^one(\/|$)/
// The packages that the shared code and the server code of core import. An allow-list, because the name of a package does
// not show that it needs a view or a browser (`zustand`, `moti`). A lane that needs a pure package adds a line, in the
// order of the alphabet, with its reason above it.
const PACKAGES = {
    shared: [
        // The keys of the SQL functions `fold` and `natural`. It imports only its own table
        '@ferrobase/client/text',
        // The rules of a form, one time for the app and the server. It has no dependency
        'json-logic-js',
        // The schemas of data. It has no dependency
        'zod',
    ],
    server: [
        // The filters of `db.find` and of the field references. It imports nothing
        '@ferrobase/client/filter',
        // Only the types of rows, such as `InferRow`. Ferrobase refuses a value from it (`server_imports_schema`)
        '@ferrobase/client/schema',
        // `defineSeed` and the types of a seed. Its one import is of types
        '@ferrobase/client/seed',
        // The keys of the SQL functions `fold` and `natural`. It imports only its own table
        '@ferrobase/client/text',
        // The server gives this module at run time
        SERVER_MODULE,
        // The rules of a form, which the server checks as the app does. It has no dependency
        'json-logic-js',
        // Reads HTML as a browser does, with no DOM. Its one dependency is `entities`
        'parse5',
        // The arguments of a function and the body of a route. It has no dependency
        'zod',
    ],
}
// Of the server folder, but only Node loads them: the helpers of the server tests, and `load-env`
const NODE_ONLY =
    /^packages\/core\/server\/(internal\/(automation\/test-rule-rows|call-memory|reports\/export\/testing\/unzip|reports\/testing\/(build-server|ledger-server|pdf-pages|route-world)|schema-client|scratch-app|server-build|server-log|test-files|test-server|test-storage-rows|test-web-forms)|lib\/load-env)\.ts$/
const THROUGH_NODE_MODULES = /(^|\/)node_modules\/(.+\/)?@tinycld\//
// `prove-imports.mjs` makes these files, and removes them
const IMPORT_PROOF =
    /^(app\/import-proof\.tsx|tests\/e2e\/import-proof-\d+\.spec\.ts|packages\/core\/server\/import-proof-\d+\.test\.ts)$/

/** `client`, `server`, `shared`, or `node` for a file that no build of the app holds. A new kind of file is `client`. */
export function sideOf(path) {
    if (GENERATED.test(path) || TEST.test(path)) return 'node'
    // The emoji modules, for the server code of each package
    if (path.startsWith('lib/')) return 'shared'
    if (path.startsWith('app/')) return 'client'
    const inPackage = /^packages\/([^/]+)\/(.+)$/.exec(path)
    if (!inPackage) return 'node'
    const [, name, inside] = inPackage
    if (/^(server|migrations)\/|^seed\.ts$/.test(inside)) return 'server'
    if (/^(shared|schema)\/|^(schema|manifest)\.ts$/.test(inside)) return 'shared'
    if (/^(tests|scripts)\/|^[\w.-]+\.config\.[cm]?[jt]s$/.test(inside)) return 'node'
    if (name === 'core' && FIXED[1].test(inside)) return 'node'
    return 'client'
}

const isInternal = path => /^packages\/[^/]+\/(client|server|shared)\/internal\//.test(path)
const packageOf = path => /^packages\/([^/]+)\//.exec(path)?.[1]

// `import { type X }` is not one: Ferrobase keeps the import of the module
function isTypeOnly(node) {
    const { parent } = node
    if (ts.isExportDeclaration(parent)) return parent.isTypeOnly
    if (ts.isImportDeclaration(parent)) return parent.importClause?.isTypeOnly ?? false
    return ts.isLiteralTypeNode(parent) || ts.isModuleDeclaration(parent)
}

/**
 * The imports of each file. An import has the `text`, `isType`, and `targets`: the files that it names, one for each
 * platform. For a file that does not exist it has the path, so that a rule sees the import of a package that is not here.
 */
export function importsOf(files, packageNames = new Map()) {
    const pathOf = (text, file) => {
        const [plain] = text.split('?')
        if (plain.startsWith('.')) return posix.join(posix.dirname(file), plain)
        if (plain.startsWith('~/')) return posix.normalize(plain.slice(2))
        const [, name, rest = ''] = /^(@tinycld\/[^/]+)(\/.*)?$/.exec(plain) ?? []
        if (!name) return
        const directory = packageNames.get(name) ?? name.slice('@tinycld/'.length)
        return posix.normalize(`packages/${directory}${rest}`)
    }
    const filesAt = path => ALL_ENDS.map(end => path + end).filter(name => files.has(name))
    const targetsOf = path => {
        if (path === undefined) return []
        const found = filesAt(path)
        if (found.length > 0) return found
        // TypeScript permits `./a.js` for the file `a.ts`
        const source = /^(.+)\.[cm]?jsx?$/.exec(path)
        const compiled = source ? filesAt(source[1]) : []
        return compiled.length > 0 ? compiled : [path]
    }
    const graph = new Map()
    for (const [file, source] of files) {
        const imports = moduleTexts(parse(source, file)).map(node => {
            const targets = targetsOf(pathOf(node.text, file))
            return { text: node.text, isType: isTypeOnly(node), targets }
        })
        graph.set(file, imports)
    }
    return graph
}

/**
 * The first way from `file` to an import that `refuses(import, target)` names. The types that another file imports do not
 * count: no build has them. With `ownTypes: false`, those of `file` do not count too. It goes on only through a target
 * that `follows`.
 */
function wayTo(file, graph, refuses, { ownTypes = true, follows = () => true } = {}) {
    const seen = new Set([file])
    const queue = [[file]]
    for (const way of queue) {
        for (const { text, isType, targets } of graph.get(way.at(-1)) ?? []) {
            if (isType && (way.length > 1 || !ownTypes)) continue
            if (targets.length === 0 && refuses(text)) return [...way, text]
            for (const target of targets) {
                if (refuses(text, target)) return [...way, target]
                if (seen.has(target) || !follows(target)) continue
                seen.add(target)
                queue.push([...way, target])
            }
        }
    }
}

const isServerImport = (text, target) =>
    text === SERVER_MODULE || (target !== undefined && sideOf(target) === 'server')
const isClientImport = (text, target) =>
    target === undefined ? VIEW_MODULE.test(text) : sideOf(target) === 'client'

const BORDERS = {
    client: [['client code reaches server code', isServerImport]],
    server: [['server code reaches client code', isClientImport]],
    shared: [
        ['shared code reaches server code', isServerImport],
        ['shared code reaches client code', isClientImport],
        ['shared code reaches a module of Node', text => isBuiltin(text)],
    ],
}

/**
 * The way from a file of core to a package that is not in `PACKAGES`, also through the root `lib/`. A text of another rule
 * is not one of them.
 */
function wayToOtherPackage(file, graph, borders) {
    const allowed = PACKAGES[sideOf(file)]
    const inside = file.slice(CORE.length)
    const holds = /^(shared|server|migrations)\/|^seed\.ts$/.test(inside) && !NODE_ONLY.test(file)
    if (!file.startsWith(CORE) || !holds || !allowed) return
    const refuses = (text, target) =>
        target === undefined &&
        !allowed.some(name => text === name || text.startsWith(`${name}/`)) &&
        !borders.some(([, isRefused]) => isRefused(text))
    return wayTo(file, graph, refuses, { follows: target => target.startsWith('lib/') })
}

export function borderProblems(graph) {
    const problems = []
    const add = (rule, way) => way && problems.push(`${rule}: ${way.join(' > ')}`)
    for (const [file, imports] of graph) {
        const own = packageOf(file)
        // The shell is the frame of core, so it can use the internal files
        if (own !== undefined) {
            for (const target of imports.flatMap(({ targets }) => targets)) {
                if (isInternal(target) && packageOf(target) !== own) {
                    problems.push(`an internal file of another package: ${file} > ${target}`)
                }
            }
        }
        for (const target of imports.flatMap(({ targets }) => targets)) {
            const isLinked = THROUGH_NODE_MODULES.test(target)
            add('a path through node_modules', isLinked && [file, target])
        }
        if (file.startsWith(CORE) && sideOf(file) === 'server') {
            for (const { text, targets } of imports) {
                const isShared = targets.some(target => target.startsWith(`${CORE}shared/`))
                if (isShared && !text.startsWith(`${NAME}shared/`)) {
                    problems.push(
                        `server code imports shared/ with no ${NAME}shared/: ${file} > ${text}`
                    )
                }
            }
        }
        const borders = BORDERS[sideOf(file)] ?? []
        for (const [rule, refuses] of borders) add(rule, wayTo(file, graph, refuses))
        add('a package that is not in PACKAGES', wayToOtherPackage(file, graph, borders))
        if (isPublicServer(file)) {
            const refuses = text => text === SERVER_MODULE
            // `RouteContext` and the other types of `ctx` are only there
            const way = wayTo(file, graph, refuses, { ownTypes: false })
            add(`a public server module reaches ${SERVER_MODULE}`, way)
        }
    }
    return problems
}

function isPublicServer(file) {
    if (!file.startsWith(`${CORE}server/`) || isInternal(file) || sideOf(file) === 'node')
        return false
    return !SERVER_ENTRIES.has(file.slice(CORE.length))
}

const withoutEnd = path =>
    path.replace(/(\/index)?(\.(web|native|android|ios))?\.[cm]?[jt]sx?$/, '')

/** `paths` are the files of core, from the root of the app. `lists` has the texts of each list, by its file. */
export function exportProblems(paths, lists) {
    const problems = []
    const listedIn = new Map()
    const modules = new Set(paths.filter(path => !TEST.test(path)).map(withoutEnd))
    for (const [list, texts] of lists) {
        for (const text of texts) {
            const path = text.replace(NAME, CORE)
            if (isInternal(path)) problems.push(`${list}: ${text} is internal`)
            else if (!modules.has(path)) problems.push(`${list}: ${text} names no file`)
            const other = listedIn.get(path)
            if (other) problems.push(`${list}: ${text} is also in ${other}`)
            listedIn.set(path, list)
        }
    }
    for (const path of paths) {
        const inside = path.slice(CORE.length)
        if (GENERATED.test(path) || FIXED.some(rule => rule.test(inside))) continue
        if (!/^(client|server|shared)\//.test(inside)) {
            problems.push(`${path} is not in client/, server/ or shared/`)
            continue
        }
        // The UI kit is public as a whole
        if (isInternal(path) || TEST.test(path) || inside.startsWith('client/ui/')) continue
        if (SERVER_ENTRIES.has(inside) || listedIn.has(withoutEnd(path))) continue
        problems.push(`${path} is in no list of ${CORE}exports/ and not in internal/`)
    }
    return problems
}

/** `mapped` and `missing` have the content of each list, by its file. An old text is in one list only. */
export function missingProblems(mapped, missing) {
    const problems = []
    const listOf = new Map()
    for (const [list, content] of mapped) {
        for (const text of coreTexts(content).keys()) listOf.set(text, list)
    }
    const missingIn = new Map()
    for (const [list, content] of missing) {
        try {
            for (const text of missingTexts(content).keys()) {
                const now = listOf.get(text)
                if (now) problems.push(`${list}: ${text} is not missing: ${now} has it`)
                const other = missingIn.get(text)
                if (other) problems.push(`${list}: ${text} is also in ${other}`)
                missingIn.set(text, list)
            }
        } catch (error) {
            problems.push(`${list}: ${error.message}`)
        }
    }
    return problems
}

/** The new paths of the table in docs/v1/core-layout.md that name no file. */
export function rowProblems(markdown, exists) {
    const row = /^\| `[^`]+` \| `((?:client|server|shared)\/[^`]+)` \|/gm
    const rows = [...markdown.matchAll(row)].map(([, path]) => path)
    if (rows.length === 0) return [`${LAYOUT} has no row`]
    return rows
        .filter(path => !exists(CORE + path))
        .map(path => `${LAYOUT}: ${path} names no file. Correct the row, or remove it`)
}

/** The first text of each line, without the comments. */
export const listedTexts = content =>
    content
        .split('\n')
        .map(line => line.trim().split(/\s+/)[0])
        .filter(text => text !== '' && !text.startsWith('#'))

const GROUP_HELPER = 'schema/through-group.ts'
// A rule names the collection by these two words. The client says `ferrobaseSchema`
const GROUP_READ = [/\bferrobaseTables\b/, /\bgroup_members\b/]

/**
 * A rule that reads `group_members` gives a right to a guest whose row is not deleted yet. So only the helper reads it,
 * and each feature has a copy of the helper of core: Ferrobase lets a schema import no file of another package.
 * `files` has each source file and its text. A comment counts too: a pattern that removes comments can remove a rule.
 */
export function groupRuleProblems(files) {
    const helper = files.get(CORE + GROUP_HELPER)
    return [...files].flatMap(([file, text]) => {
        if (!file.startsWith('packages/') || TEST.test(file) || GENERATED.test(file)) return []
        if (file.endsWith(`/${GROUP_HELPER}`)) {
            return text === helper ? [] : [`${file} is not the same as ${CORE}${GROUP_HELPER}`]
        }
        if (!GROUP_READ.every(word => word.test(text))) return []
        return [
            `${file} reads group_members of ferrobaseTables: use throughGroup of ${GROUP_HELPER}`,
        ]
    })
}

const COPY_MARK = '// copy-of:'
const COPY_OF = /^\/\/ copy-of: (@tinycld\/[^/\s]+)\/(\S+)$/

/**
 * A schema of a feature can import no file of another package (G211), so it has a copy of the rules module of its peer.
 * The first line of the copy and of the source names the source: `// copy-of: @tinycld/<package>/<path>`. An old copy
 * can give a right that the source took away. With no source package here, there is nothing to compare.
 */
export function copyProblems(files, packageNames, hasPackage) {
    return [...files].flatMap(([file, text]) => {
        if (!text.startsWith(COPY_MARK)) return []
        const [line] = text.split('\n', 1)
        const [, name, path] = COPY_OF.exec(line) ?? []
        if (!name)
            return [`${file}: the first line is not "${COPY_MARK} @tinycld/<package>/<path>"`]
        const directory = packageNames.get(name) ?? name.slice('@tinycld/'.length)
        if (!hasPackage(directory)) return []
        const source = `packages/${directory}/${path}`
        const original = files.get(source)
        if (original === undefined) return [`${file} is a copy of ${source}, which is not there`]
        if (original.split('\n', 1)[0] !== line) {
            return [`${file} is a copy of ${source}, whose first line is not "${line}"`]
        }
        return original === text
            ? []
            : [`${file} is not the same as ${source}: copy the source again`]
    })
}

export function layoutProblems(appDir) {
    const glob = pattern =>
        globSync(pattern, { cwd: appDir, exclude: ['**/node_modules/**'] }).sort()
    const read = file => readFileSync(join(appDir, file), 'utf8')
    const sources = glob(`{app,lib,packages,tests}/**/*.{${KINDS}}`).filter(
        file => !IMPORT_PROOF.test(file) && !file.endsWith('.d.ts')
    )
    const names = new Map(
        glob('packages/*/package.json').map(file => [JSON.parse(read(file)).name, packageOf(file)])
    )
    const files = new Map(sources.map(file => [file, read(file)]))
    const graph = importsOf(files, names)

    const paths = globSync(`${CORE}**/*`, { cwd: appDir, withFileTypes: true })
        .filter(entry => entry.isFile() && !entry.name.startsWith('.'))
        .filter(entry => !entry.parentPath.includes('node_modules'))
        .map(entry => posix.relative(appDir, join(entry.parentPath, entry.name)))
    const contents = files => files.map(file => [file, read(file)])
    const mapped = contents([...glob(`${CORE}exports/*.txt`), TESTING_TEXTS])
    const lists = mapped.map(([file, content]) => [file, listedTexts(content)])
    return [
        ...borderProblems(graph),
        ...groupRuleProblems(files),
        ...copyProblems(files, names, name => existsSync(join(appDir, 'packages', name))),
        ...exportProblems(paths.sort(), lists),
        ...missingProblems(mapped, contents(glob(MISSING_TEXTS))),
        ...rowProblems(read(LAYOUT), path => existsSync(join(appDir, path))),
    ]
}

if (import.meta.main) {
    const problems = layoutProblems(resolve(dirname(fileURLToPath(import.meta.url)), '..'))
    if (problems.length > 0) {
        console.log([...problems, `The rules are in ${LAYOUT}`].join('\n'))
        process.exitCode = 1
    }
}
