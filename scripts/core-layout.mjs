// The checks that hold the layout of packages/core/ and the border between client and server code, in core, in the shell
// and in each feature of packages/. `pnpm run check` runs them. The rules are in docs/v1/core-layout.md.
import './node-version.mjs'
import { existsSync, globSync, readFileSync } from 'node:fs'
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
// `ferrobase types` writes these. `ferrobase-rpc.ts` imports the types of the server functions for the client.
const GENERATED =
    /^packages\/[^/]+\/(ferrobase-rpc\.ts|server\/(ferrobase-[\w.-]+|tsconfig\.json))$/
// Ferrobase reads the first line at these paths. Only Node loads the files of the second line.
const FIXED = [
    /^(manifest\.ts|schema\.ts|seed\.ts|package\.json|(help|migrations|schema|seed-assets)\/.+)$/,
    /^((e2e-[\w-]+|playwright-config|vitest-config)\.ts|(scripts|exports)\/.+)$/,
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

/** `client`, `server`, `shared`, or `node` for a file that no build of the app holds. A new kind of file is `client`. */
export function sideOf(path) {
    if (GENERATED.test(path) || TEST.test(path)) return 'node'
    // The seed and the emoji modules, for the server code of each package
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

function isTypeOnly(node) {
    const { parent } = node
    if (ts.isExportDeclaration(parent)) return parent.isTypeOnly
    if (!ts.isImportDeclaration(parent)) return ts.isLiteralTypeNode(parent)
    const clause = parent.importClause
    if (!clause) return false
    if (clause.isTypeOnly) return true
    const names = clause.namedBindings
    if (clause.name || !names || !ts.isNamedImports(names)) return false
    return names.elements.length > 0 && names.elements.every(name => name.isTypeOnly)
}

/**
 * The imports of each file. An import has the `text`, `isType`, and `targets`: the files that it names, one for each
 * platform. For a file that does not exist it has the path, so that a rule sees the import of a package that is not here.
 */
export function importsOf(files, packageNames = new Map()) {
    const pathOf = (text, file) => {
        const [plain] = text.split('?')
        if (plain.startsWith('.')) return posix.join(posix.dirname(file), plain)
        if (plain.startsWith('~/')) return plain.slice(2)
        const [, name, rest] = /^(@tinycld\/[^/]+)(\/.*)?$/.exec(plain) ?? []
        if (!name) return
        return `packages/${packageNames.get(name) ?? name.slice('@tinycld/'.length)}${rest ?? ''}`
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
 * count: no build has them.
 */
function wayTo(file, graph, refuses) {
    const seen = new Set([file])
    const queue = [[file]]
    for (const way of queue) {
        for (const { text, isType, targets } of graph.get(way.at(-1)) ?? []) {
            if (isType && way.length > 1) continue
            if (targets.length === 0 && refuses(text)) return [...way, text]
            for (const target of targets) {
                if (refuses(text, target)) return [...way, target]
                if (seen.has(target)) continue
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
        ['shared code reaches a module of Node', text => text.startsWith('node:')],
    ],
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
        for (const [rule, refuses] of BORDERS[sideOf(file)] ?? []) {
            add(rule, wayTo(file, graph, refuses))
        }
        if (isPublicServer(file)) {
            const refuses = text => text === SERVER_MODULE
            add(`a public server module reaches ${SERVER_MODULE}`, wayTo(file, graph, refuses))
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

export function layoutProblems(appDir) {
    const glob = pattern =>
        globSync(pattern, { cwd: appDir, exclude: ['**/node_modules/**'] }).sort()
    const read = file => readFileSync(join(appDir, file), 'utf8')
    const sources = glob(`{app,lib,packages,tests}/**/*.{${KINDS}}`)
        // `prove-imports.mjs` makes these, and removes them
        .filter(file => !file.includes('import-proof') && !file.endsWith('.d.ts'))
    const names = new Map(
        glob('packages/*/package.json').map(file => [JSON.parse(read(file)).name, packageOf(file)])
    )
    const graph = importsOf(new Map(sources.map(file => [file, read(file)])), names)

    const paths = globSync(`${CORE}**/*`, { cwd: appDir, withFileTypes: true })
        .filter(entry => entry.isFile() && !entry.name.startsWith('.'))
        .filter(entry => !entry.parentPath.includes('node_modules'))
        .map(entry => posix.relative(appDir, join(entry.parentPath, entry.name)))
    const contents = files => files.map(file => [file, read(file)])
    const mapped = contents([...glob(`${CORE}exports/*.txt`), TESTING_TEXTS])
    const lists = mapped.map(([file, content]) => [file, listedTexts(content)])
    return [
        ...borderProblems(graph),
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
