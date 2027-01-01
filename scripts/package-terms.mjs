// The terms of a package have two halves: the client reads the slot `core.terms`, and the server knows the version from
// `provideTerms`. With one half, the owner can never accept, or is never asked. This finds a package with one half.
//   node scripts/package-terms.mjs <package>...
//
// It reads the source and does not run it. So it takes each call in the package as one that runs at the load, also a call
// in a function or in a file that the entry does not import. It does not find a slot that the manifest takes from another
// file, nor a call by a re-export of `provideTerms` or by a function around it.
//
// It also finds a relative import of the terms in a file with the call, which the web build refuses.
import { existsSync, globSync, readFileSync } from 'node:fs'
import { basename, dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SLOT = 'core.terms'
const REGISTRY = '@tinycld/core/server/terms/registry'
const PROVIDE = 'provideTerms'

const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)

/** The property of the slot `slot` in the manifest, or undefined. */
function slotIn(node, slot) {
    if (isSlot(node, slot)) return node
    return ts.forEachChild(node, child => slotIn(child, slot))
}

function isSlot(node, slot) {
    if (!ts.isPropertyAssignment(node)) return false
    const { name } = node
    const text = ts.isComputedPropertyName(name) ? name.expression : name
    return ts.isStringLiteralLike(text) && text.text === slot
}

const manifestOf = dir => parse('manifest.ts', readFileSync(join(dir, 'manifest.ts'), 'utf8'))

/** If the manifest of the package in `dir` gives something to the slot `slot`. */
export const hasSlot = (dir, slot) => slotIn(manifestOf(dir), slot) !== undefined

const withoutExtension = path => path.replace(/\.(ts|tsx|js|mjs)$/, '')

/** The path of the module of the slot in the package, with no extension. Null when it is not there as a text. */
function moduleOf(slot) {
    const value = slot?.initializer
    if (value === undefined) return null
    const property =
        ts.isObjectLiteralExpression(value) &&
        value.properties.find(entry => entry.name?.getText() === 'module')
    const text = property ? property.initializer : value
    return text && ts.isStringLiteralLike(text)
        ? withoutExtension(posix.normalize(text.text))
        : null
}

/** The relative paths by which `source`, the file `file` of the package, imports `module`. */
function relativeImports(source, file, module) {
    return source.statements
        .filter(statement => ts.isImportDeclaration(statement))
        .filter(statement => !statement.importClause?.isTypeOnly)
        .map(statement => statement.moduleSpecifier.text)
        .filter(path => path.startsWith('.'))
        .filter(path => withoutExtension(posix.join(posix.dirname(file), path)) === module)
}

/** The texts that call `provideTerms` in this file, such as `registry.provideTerms`. */
function callNames(source) {
    const names = new Set()
    for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement)) continue
        if (statement.moduleSpecifier.text !== REGISTRY) continue
        const bindings = statement.importClause?.namedBindings
        if (bindings === undefined) continue
        if (ts.isNamespaceImport(bindings)) {
            names.add(`${bindings.name.text}.${PROVIDE}`)
            continue
        }
        for (const { name, propertyName } of bindings.elements) {
            if ((propertyName ?? name).text === PROVIDE) names.add(name.text)
        }
    }
    return names
}

/**
 * The calls of `provideTerms` in the package, and the imports of `module` by a relative path in the files with a call.
 * The `name` of a call is null when the call does not have it as a text.
 */
function callsOf(dir, module) {
    const calls = []
    const imports = []
    const files = globSync('**/*.{ts,tsx,js,mjs}', { cwd: dir, exclude: ['**/node_modules'] })
    for (const file of files.sort()) {
        if (/\.(test|spec)\.\w+$/.test(file)) continue
        const text = readFileSync(join(dir, file), 'utf8')
        // A parse of each file of a large package is slow
        if (!text.includes(PROVIDE)) continue
        const source = parse(file, text)
        const names = callNames(source)
        const visit = node => {
            if (ts.isCallExpression(node) && names.has(node.expression.getText(source))) {
                const [name] = node.arguments
                calls.push({ file, name: name && ts.isStringLiteralLike(name) ? name.text : null })
            }
            ts.forEachChild(node, visit)
        }
        visit(source)
        if (!calls.some(call => call.file === file)) continue
        for (const path of relativeImports(source, file, module)) imports.push({ file, path })
    }
    return { calls, imports }
}

/** The problems of the package in the directory `dir`, whose last part is its name. */
export function termsProblems(dir) {
    const pkg = basename(dir)
    const slot = slotIn(manifestOf(dir), SLOT)
    const isGiven = slot !== undefined
    const module = moduleOf(slot)
    const { calls, imports } = callsOf(dir, module)
    const isOfOther = ({ name }) => name !== null && name !== pkg
    const problems = calls
        .filter(isOfOther)
        .map(
            ({ file, name }) =>
                `${pkg}: ${file} calls ${PROVIDE}('${name}', …). A package gives only its own terms`
        )
    for (const { file, path } of imports) {
        problems.push(
            `${pkg}: ${file} imports the terms as '${path}'. A file that server code imports by a relative path is server code for the build, and the web build then stops with server_code_imported. Import '@tinycld/${pkg}/${module}'`
        )
    }
    const own = calls.find(call => !isOfOther(call))
    if (isGiven && own === undefined) {
        problems.push(
            `${pkg}: the manifest gives terms to the slot '${SLOT}', and no file of the package calls ${PROVIDE}('${pkg}', …). The server would refuse each acceptance`
        )
    }
    if (!isGiven && own !== undefined) {
        problems.push(
            `${pkg}: ${own.file} calls ${PROVIDE}, and the manifest gives nothing to the slot '${SLOT}'. The app would open with no question to the owner`
        )
    }
    return problems
}

function main(names) {
    for (const name of names) {
        const dir = join(APP_DIR, 'packages', name)
        if (!existsSync(join(dir, 'manifest.ts')))
            throw new Error(`no package in packages/: ${name}`)
        const problems = termsProblems(dir)
        for (const problem of problems) console.log(problem)
        if (problems.length > 0) process.exitCode = 1
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv.slice(2))
}
