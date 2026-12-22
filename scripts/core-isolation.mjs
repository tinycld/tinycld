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
const SELECTS_PACKAGE = /package|pkg|slug/i
const COMPARISONS = new Set([
    ts.SyntaxKind.EqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
])

// A package can have the name of a common word, such as `text`. Thus a bare name is a reference only where
// the code around it selects a package.
function selectsPackage(node, source) {
    const test = other => SELECTS_PACKAGE.test(other.getText(source))
    for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
        if (ts.isStatement(parent) && !ts.isVariableStatement(parent)) return false
        if (ts.isCaseClause(parent)) return test(parent.parent.parent.expression)
        if (ts.isBinaryExpression(parent) && COMPARISONS.has(parent.operatorToken.kind)) {
            return test(parent.left === child ? parent.right : parent.left)
        }
        if (ts.isCallExpression(parent)) {
            const others = parent.arguments.filter(a => a !== child && !ts.isStringLiteralLike(a))
            return [parent.expression, ...others].some(test)
        }
        const isNamed =
            ts.isVariableDeclaration(parent) ||
            ts.isPropertyAssignment(parent) ||
            ts.isPropertyDeclaration(parent) ||
            ts.isPropertySignature(parent) ||
            ts.isParameter(parent) ||
            ts.isBindingElement(parent) ||
            ts.isJsxAttribute(parent) ||
            ts.isTypeAliasDeclaration(parent)
        if (isNamed) return test(parent.name)
    }
    return false
}

function ruleFor(node, source, { name, collections }) {
    const { text } = node
    const startsPath = ts.isStringLiteralLike(node) || node.kind === ts.SyntaxKind.TemplateHead
    if (new RegExp(`^@tinycld/${name}(/|$)|(^|/)packages/${name}(/|$)`).test(text)) return 'import'
    if (new RegExp(`/(api|a|p)/${name}($|[/?#])`).test(text)) return 'route'
    if (startsPath && new RegExp(`^/${name}($|[/?#])`).test(text)) return 'route'
    if (collections.some(c => new RegExp(`^${name}/${c}($|[^A-Za-z0-9_])`).test(text)))
        return 'collection'
    if (new RegExp(`^${name}:[a-z]`).test(text)) return 'package'
    if (text === name && selectsPackage(node, source)) return 'package'
}

export function findReferences({ files, packages }) {
    const found = []
    for (const { path, text } of files) {
        // Only the string literals count, so a comment or an identifier is never a reference
        const kind = path.endsWith('.json') ? ts.ScriptKind.JSON : undefined
        const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind)
        const visit = node => {
            if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
                const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
                for (const pkg of packages) {
                    const rule = ruleFor(node, source, pkg)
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

function featurePackages() {
    const dir = join(APP_DIR, 'packages')
    if (!existsSync(dir)) return []
    return readdirSync(dir)
        .filter(name => name !== 'core' && existsSync(join(dir, name, 'manifest.ts')))
        .map(name => ({ name, collections: collectionsOf(name) }))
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
    const packages = featurePackages()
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
