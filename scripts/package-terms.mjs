// The terms of a package have two halves: the client reads the slot `core.terms`, and the server knows the version from
// `provideTerms`. With one half, the owner can never accept, or is never asked. This finds a package with one half.
//   node scripts/package-terms.mjs <package>...
//
// It reads the source and does not run it. So it takes each call in the package as one that runs at the load, also a call
// in a function or in a file that the entry does not import. It does not find a slot that the manifest takes from another
// file, nor a call by a re-export of `provideTerms` or by a function around it.
import { existsSync, globSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SLOT = 'core.terms'
const REGISTRY = '@tinycld/core/server/terms/registry'
const PROVIDE = 'provideTerms'

const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)

const hasSlotIn = node => isSlot(node) || ts.forEachChild(node, hasSlotIn) || false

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

/** The calls of `provideTerms` in the package. `name` is null when the call does not have it as a text. */
function callsOf(dir) {
    const calls = []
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
    }
    return calls
}

/** The problems of the package in the directory `dir`, whose last part is its name. */
export function termsProblems(dir) {
    const pkg = basename(dir)
    const hasSlot = hasSlotIn(parse('manifest.ts', readFileSync(join(dir, 'manifest.ts'), 'utf8')))
    const calls = callsOf(dir)
    const isOfOther = ({ name }) => name !== null && name !== pkg
    const problems = calls
        .filter(isOfOther)
        .map(
            ({ file, name }) =>
                `${pkg}: ${file} calls ${PROVIDE}('${name}', …). A package gives only its own terms`
        )
    const own = calls.find(call => !isOfOther(call))
    if (hasSlot && own === undefined) {
        problems.push(
            `${pkg}: the manifest gives terms to the slot '${SLOT}', and no file of the package calls ${PROVIDE}('${pkg}', …). The server would refuse each acceptance`
        )
    }
    if (!hasSlot && own !== undefined) {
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
