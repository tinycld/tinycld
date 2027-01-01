import { existsSync, globSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, test } from 'vitest'

// The server loads the entry files of each package, with all that they import, for each call that needs a new runtime, and
// that counts in the memory of the call. The engine of the reports is large, so only `import()` in a handler loads it.

const root = resolve(import.meta.dirname, '../../..')
const ENGINE =
    /^packages\/core\/(shared\/internal\/reports\/definition|server\/internal\/reports\/engine)\//

type Read = (path: string) => string | null

const readFile: Read = path => {
    const file = join(root, path)
    return existsSync(file) ? readFileSync(file, 'utf8') : null
}

/** The directory of each package by its npm name, which can differ from the name of the directory. */
type Packages = ReadonlyMap<string, string>

const packages: Packages = new Map(
    globSync('packages/*/package.json', { cwd: root }).map(file => [
        JSON.parse(readFileSync(join(root, file), 'utf8')).name,
        dirname(file),
    ])
)

/** The modules that a file loads at its start: not those of `import type` or of `import()`. */
function staticImports(source: string): string[] {
    const { statements } = ts.createSourceFile('a.ts', source, ts.ScriptTarget.Latest)
    return statements.flatMap(statement => {
        if (ts.isImportDeclaration(statement)) {
            if (statement.importClause?.isTypeOnly) return []
        } else if (!ts.isExportDeclaration(statement) || statement.isTypeOnly) return []
        const { moduleSpecifier } = statement
        return moduleSpecifier && ts.isStringLiteral(moduleSpecifier) ? [moduleSpecifier.text] : []
    })
}

/** The path of an import of a file of a package, or undefined for another library. */
function pathOf(text: string, from: string, dirs: Packages): string | undefined {
    if (text.startsWith('.')) return relative(root, resolve(root, from, '..', text))
    const [, name, rest] = /^((?:@[^/]+\/)?[^/]+)\/(.+)$/.exec(text) ?? []
    const dir = dirs.get(name ?? '')
    if (dir) return `${dir}/${rest}`
    // Each name of this scope is a package of the app, so an absent one is an error
    if (name?.startsWith('@tinycld/')) throw new Error(`${from} imports ${text}, which is no file`)
}

function fileOf(specifier: string, from: string, read: Read, dirs: Packages): string | undefined {
    const text = specifier.replace(/\?optional$/, '')
    // The build gives `undefined` for an optional peer that is not here, so it loads nothing
    const isOptional = text !== specifier
    const name = /^(?:@[^/]+\/)?[^/]+/.exec(text)?.[0] ?? ''
    if (isOptional && !text.startsWith('.') && !dirs.has(name)) return
    const path = pathOf(text, from, dirs)
    if (path === undefined) return
    const file = [path, `${path}.ts`, `${path}/index.ts`].find(
        one => one.endsWith('.ts') && read(one) !== null
    )
    if (!file) throw new Error(`${from} imports ${specifier}, which is no file`)
    return file
}

/** The files on the way from an entry file to the engine, or null. */
function wayToEngine(
    entry: string,
    read: Read = readFile,
    dirs: Packages = packages
): string[] | null {
    const seen = new Set([entry])
    const ways = [[entry]]
    for (const way of ways) {
        const from = way.at(-1) ?? entry
        if (ENGINE.test(from)) return way
        for (const text of staticImports(read(from) ?? '')) {
            const file = fileOf(text, from, read, dirs)
            if (!file || seen.has(file)) continue
            seen.add(file)
            ways.push([...way, file])
        }
    }
    return null
}

const entries = globSync('packages/*/server/{index,rpc}.ts', { cwd: root }).sort()

test('there are entry files', () => {
    expect(entries).toContain('packages/core/server/index.ts')
    expect(entries).toContain('packages/core/server/rpc.ts')
})

test.each(entries)('%s does not load the engine of the reports', entry => {
    expect(wayToEngine(entry)).toBeNull()
})

// The parser of HTML takes memory of each call that loads it, so only the package that calls these modules imports them
const TEXT = /^packages\/core\/server\/(internal\/text\/|text\/(html|htmldiff)\.ts$)/
/** True for an import of each kind, by the name of a package or by a relative path. */
function importsText(from: string, source: string): boolean {
    return ts.preProcessFile(source, true, true).importedFiles.some(({ fileName }) => {
        if (fileName === 'parse5') return true
        const path = fileName.startsWith('.')
            ? relative(root, resolve(root, from, '..', fileName))
            : fileName.replace(/^@tinycld\//, 'packages/')
        return TEXT.test(path) || TEXT.test(`${path}.ts`)
    })
}

test('no other file of core imports the modules of HTML', () => {
    const files = globSync('packages/core/**/*.{ts,tsx}', { cwd: root }).filter(
        path => !TEXT.test(path) && !/\.test\.tsx?$/.test(path)
    )
    expect(files).toContain('packages/core/server/index.ts')
    expect(files.filter(path => importsText(path, readFile(path) ?? ''))).toEqual([])
})

test.each([
    ['a relative path', "import { readHtml } from './text/html'"],
    ['a relative path up', "export * from '../server/internal/text/parse'"],
    ['import()', "const load = () => import('./text/htmldiff')"],
    ['the name of the package', "import 'parse5'"],
])('%s to a module of HTML counts', (_name, source) => {
    expect(importsText('packages/core/server/index.ts', source)).toBe(true)
})

test('another relative import does not count', () => {
    const source = "import './internal/reports'\nimport { text } from './context'"
    expect(importsText('packages/core/server/index.ts', source)).toBe(false)
})

describe('the way to the engine', () => {
    const entry = 'packages/core/server/index.ts'
    const reports = 'packages/core/server/internal/reports/index.ts'
    const run = 'packages/core/server/internal/reports/run.ts'
    const load = 'packages/core/shared/internal/reports/definition/load.ts'
    const text = '@tinycld/core/shared/internal/reports/definition/load'
    const wayOf = (files: Record<string, string>) =>
        wayToEngine(
            entry,
            path => ({ [entry]: "import './internal/reports'", ...files })[path] ?? null
        )

    test('goes through other files', () => {
        const files = {
            [reports]: "export * from './run'",
            [run]: `import { loadSpec } from '${text}'`,
            [load]: '',
        }
        expect(wayOf(files)).toEqual([entry, reports, run, load])
    })

    // The name of a package can differ from its directory, and an optional peer can be absent
    const dirs = new Map([['@tinycld/fruit-takeout', 'packages/ftake']])
    const fromEntry = (source: string, files: Record<string, string> = {}) =>
        wayToEngine(entry, path => ({ [entry]: source, ...files })[path] ?? null, dirs)

    test('goes through a package whose name differs from its directory', () => {
        const engine = 'packages/core/server/internal/reports/engine/run.ts'
        const files = {
            'packages/ftake/lib/read.ts': "import '../../core/server/internal/reports/engine/run'",
            [engine]: '',
        }
        for (const text of ['lib/read', 'lib/read?optional']) {
            const way = fromEntry(`import '@tinycld/fruit-takeout/${text}'`, files)
            expect(way).toEqual([entry, 'packages/ftake/lib/read.ts', engine])
        }
    })

    test('does not stop at an optional import of an absent package', () => {
        expect(fromEntry("import pears from '@tinycld/pears/lib/list?optional'")).toBeNull()
        expect(fromEntry("import pears from '@acme/pears/lib/list?optional'")).toBeNull()
    })

    test.each([
        '@tinycld/pears/lib/list',
        '@tinycld/fruit-takeout/lib/none',
        '@tinycld/fruit-takeout/lib/none?optional',
        './none',
        // A relative path is of no package, so the build does not take it as optional
        './none?optional',
    ])('stops at %s, which is no file', text => {
        expect(() => fromEntry(`import '${text}'`)).toThrow('which is no file')
    })

    test('does not go through import() or the import of a type', () => {
        const files = {
            [reports]: `import type { LoadedSpec } from '${text}'\nexport const run = () => import('./run')`,
            [run]: `import { loadSpec } from '${text}'`,
            [load]: '',
        }
        expect(wayOf(files)).toBeNull()
    })
})
