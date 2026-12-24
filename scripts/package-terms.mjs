// The terms of a package have two halves: the client reads the slot `core.terms`, and the server knows the version from
// `provideTerms`. With one half, the owner can never accept, or is never asked. This finds a package with one half.
//   node scripts/package-terms.mjs <package>...
//
// It reads the source and does not run it. So it takes each call in `server/` as one that runs at the load, also a call
// in a function or in a file that the entry does not import. A slot that the manifest takes from another file is not found.
import { existsSync, globSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SLOT = 'core.terms'
const REGISTRY = '@tinycld/core/server/terms/registry'
const PROVIDE = 'provideTerms'

const parse = file =>
    ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)

function hasNode(source, matches) {
    const visit = node => matches(node) || ts.forEachChild(node, visit) || false
    return visit(source)
}

function isSlot(node) {
    if (!ts.isPropertyAssignment(node)) return false
    const { name } = node
    const text = ts.isComputedPropertyName(name) ? name.expression : name
    return ts.isStringLiteralLike(text) && text.text === SLOT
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

function callsProvide(file, pkg) {
    const source = parse(file)
    const names = callNames(source)
    return hasNode(source, node => {
        if (!ts.isCallExpression(node) || !names.has(node.expression.getText(source))) return false
        const [name] = node.arguments
        return name === undefined || !ts.isStringLiteralLike(name) || name.text === pkg
    })
}

/** The problems of the package in the directory `dir`, whose last part is its name. */
export function termsProblems(dir) {
    const pkg = basename(dir)
    const hasSlot = hasNode(parse(join(dir, 'manifest.ts')), isSlot)
    const caller = globSync('server/**/*.{ts,js,mjs}', { cwd: dir })
        .filter(path => !/\.(test|spec)\.\w+$/.test(path))
        .sort()
        .find(path => callsProvide(join(dir, path), pkg))
    if (hasSlot && caller === undefined) {
        return [
            `${pkg}: the manifest gives terms to the slot '${SLOT}', and no file in server/ calls ${PROVIDE}('${pkg}', …). The server would refuse each acceptance`,
        ]
    }
    if (!hasSlot && caller !== undefined) {
        return [
            `${pkg}: ${caller} calls ${PROVIDE}, and the manifest gives nothing to the slot '${SLOT}'. The app would open with no question to the owner`,
        ]
    }
    return []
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
