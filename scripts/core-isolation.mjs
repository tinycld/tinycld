// Core must not name a feature package: the app has to build and run with no feature, and a new package must
// need no change in core. This finds the names of the packages of this app in the code of core and of the shell.
// It sees only the features that are cloned into packages/, and it has no allow list.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FERROBASE = resolve(APP_DIR, '../ferrobase/ferrobase')
const SCAN_ROOTS = ['app', 'lib', 'packages/core']
const EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'])
const SELECTS_PACKAGE = /package|pkg|slug|registry|installed/i
const COMPARISONS = new Set([
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
])
// A path segment before a package name that makes the rest an address of that package
const IMPORT_PARENT = '(packages|\\.\\.)'
const ROUTE_PARENT = '(api|a|p)'
// Any word after `name:` is too wide: `text:center` is not a scope
const SCOPE = '(read|write|send|delete|manage|admin)'

// A package can have the name of a common word, such as `text`. Thus a bare name is a reference only where the
// code around it selects a package: the other side of a comparison, the value of a `switch`, a function that
// gets it, or the variable, property or attribute that holds it.
// Known gap: `name === 'x'` with nothing around it that says "package" is not found.
function selectsPackage(node, source) {
    const test = other => SELECTS_PACKAGE.test(other.getText(source))
    for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
        if (ts.isCaseClause(parent)) {
            if (test(parent.parent.parent.expression)) return true
        } else if (ts.isBinaryExpression(parent) && COMPARISONS.has(parent.operatorToken.kind)) {
            if (test(parent.left === child ? parent.right : parent.left)) return true
        } else if (
            ts.isBinaryExpression(parent) &&
            parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
        ) {
            return test(parent.left)
        } else if (ts.isCallExpression(parent)) {
            // `['x'].includes(slug)`: the name is in the receiver, and the argument says what it is
            const args = child === parent.expression ? parent.arguments : []
            const others = [...args].filter(a => !ts.isStringLiteralLike(a))
            if ([parent.expression, ...others].some(test)) return true
        } else if (holdsValue(parent)) {
            return test(parent.name)
        }
    }
    return false
}

function holdsValue(node) {
    return (
        ts.isVariableDeclaration(node) ||
        ts.isPropertyAssignment(node) ||
        ts.isPropertyDeclaration(node) ||
        ts.isPropertySignature(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isJsxAttribute(node) ||
        ts.isTypeAliasDeclaration(node)
    )
}

// The names that an array (also the pairs of a `Map`) or the keys of an object hold
function groupedNames(node) {
    if (ts.isArrayLiteralExpression(node)) {
        return node.elements
            .map(e => (ts.isArrayLiteralExpression(e) ? e.elements[0] : e))
            .filter(e => e && ts.isStringLiteralLike(e))
    }
    if (ts.isObjectLiteralExpression(node)) {
        return node.properties
            .filter(p => ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p))
            .map(p => p.name)
            .filter(n => ts.isIdentifier(n) || ts.isStringLiteralLike(n))
    }
    return []
}

// The last literal before `node` in a chain of `+`
function textBefore(node) {
    const { parent } = node
    if (!ts.isBinaryExpression(parent) || parent.operatorToken.kind !== ts.SyntaxKind.PlusToken)
        return ''
    if (parent.right !== node) return ''
    let left = parent.left
    while (ts.isBinaryExpression(left)) left = left.right
    return ts.isStringLiteralLike(left) ? left.text : ''
}

function pathRule(node, name) {
    const { text } = node
    const segment = `${name}($|[/?#])`
    const follows = parent =>
        new RegExp(`(^|/)${parent}/${segment}`).test(text) ||
        (new RegExp(`^${segment}`).test(text) &&
            new RegExp(`(^|/)${parent}/$`).test(textBefore(node)))
    if (new RegExp(`^@tinycld/${segment}`).test(text) || follows(IMPORT_PARENT)) return 'import'
    // A path from the root, or the part of a template after its base address
    if (follows(ROUTE_PARENT) || new RegExp(`^/${segment}`).test(text)) return 'route'
}

function ruleFor(node, source, { name, collections }, grouped) {
    const { text } = node
    if (grouped.has(node)) return text === name ? 'package' : undefined
    if (!ts.isStringLiteralLike(node) && !ts.isTemplateLiteralToken(node)) return
    const path = pathRule(node, name)
    if (path) return path
    if (collections.some(c => new RegExp(`^${name}/${c}($|[^A-Za-z0-9_])`).test(text)))
        return 'collection'
    if (new RegExp(`^${name}:${SCOPE}($|\\s)`).test(text)) return 'package'
    if (text === name && selectsPackage(node, source)) return 'package'
}

export function findReferences({ files, packages }) {
    const names = new Set(packages.map(p => p.name))
    const found = []
    for (const { path, text } of files) {
        // Only string literals and object keys count, so a comment or an identifier is never a reference
        const kind = path.endsWith('.json') ? ts.ScriptKind.JSON : undefined
        const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind)
        const grouped = new Set()
        const visit = node => {
            const held = groupedNames(node).filter(n => names.has(n.text))
            if (new Set(held.map(n => n.text)).size > 1) for (const n of held) grouped.add(n)
            const isText = ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)
            if (isText || grouped.has(node)) {
                const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
                for (const pkg of packages) {
                    const rule = ruleFor(node, source, pkg, grouped)
                    if (rule) found.push({ file: path, line, rule })
                }
            }
            ts.forEachChild(node, visit)
        }
        visit(source)
    }
    return found
}

function collectionsOf(name) {
    if (!existsSync(join(APP_DIR, 'packages', name, 'schema.ts'))) return []
    const schema = execFileSync(FERROBASE, ['schema', 'print', '--app', '.', '--package', name], {
        cwd: APP_DIR,
        encoding: 'utf8',
    })
    return Object.keys(JSON.parse(schema).collections)
}

export function featureNames() {
    const dir = join(APP_DIR, 'packages')
    if (!existsSync(dir)) return []
    return readdirSync(dir).filter(
        name => name !== 'core' && existsSync(join(dir, name, 'manifest.ts'))
    )
}

function trackedFiles() {
    return execFileSync('git', ['ls-files', '-z', '--', ...SCAN_ROOTS], {
        cwd: APP_DIR,
        encoding: 'utf8',
    })
        .split('\0')
        .filter(path => EXTENSIONS.has(extname(path)) && existsSync(join(APP_DIR, path)))
        .map(path => ({ path, text: readFileSync(join(APP_DIR, path), 'utf8') }))
}

function main() {
    const packages = featureNames().map(name => ({ name, collections: collectionsOf(name) }))
    // With no feature there is no name to find, and "no reference" would say more than is known
    if (packages.length === 0) {
        console.log('skipped core isolation: no feature package in packages/')
        return
    }
    const files = trackedFiles()
    const found = findReferences({ files, packages })
    for (const { file, line, rule } of found)
        console.log(`${file}:${line}: names a package (${rule})`)
    console.log(
        `${found.length} reference(s): ${packages.length} package(s), ${files.length} file(s)`
    )
    if (found.length > 0) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
