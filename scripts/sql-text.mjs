// The engine of the reports makes SQL from the definition of a user. Its text comes only from a template with a tag of
// `engine/sql/fragment`. This has the places where code can use a tag, and refuses each other use. So it needs no list of
// the ways around a tag: a tag can get no other name, and no function gets a tag.
//   node scripts/sql-text.mjs
import { globSync, readFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPORTS = 'packages/core/server/internal/reports'
const FRAGMENT = `${REPORTS}/engine/sql/fragment`
const ADAPTER = `${REPORTS}/engine/server-read`

// A place that ends with `/` is a directory. Put a new place here
const PLACES = {
    /** The files that write SQL: a tag before a template, `sql.join(…)`, and an import by its own name. */
    tags: [`${REPORTS}/engine/`],
    /** The file that makes the tags. */
    definition: [`${FRAGMENT}.ts`],
    /** `read.sql`, `read.join` and `read.all` of the server. Each other file gives this read to `serverRead`. */
    serverRead: [`${ADAPTER}.ts`],
}

const TAGS = new Set(['sql', 'storedSql', 'rowsSql'])
/** The methods of the read of the engine. They take only a statement, which has its text from a tag. */
const READ_METHODS = new Set(['all', 'stream', 'collections'])

// The tag has the same check when it runs. This one also finds a template that no test runs
const PLAIN = /^[\t\n\x20-\x7e]*$/
const COMMENT = /--|\/\*/

const isIn = (file, places) =>
    places.some(place => (place.endsWith('/') ? file.startsWith(place) : file === place))

/** The path of the module that `specifier` names in `file`, with no `.ts`. It is undefined for a path in a variable. */
function moduleOf(file, specifier) {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return
    const path = specifier.text.replace(/\.ts$/, '')
    if (path.startsWith('.')) return posix.join(posix.dirname(file), path)
    return path.replace(/^@tinycld\/core\//, 'packages/core/')
}

/** `a.name` */
const isAccess = node => ts.isPropertyAccessExpression(node.parent) && node.parent.name === node

/** The key in `{ name: … }`. */
const isKey = node => ts.isPropertyAssignment(node.parent) && node.parent.name === node

const isCalled = node => ts.isCallExpression(node.parent) && node.parent.expression === node

/** `const { name } = …` and `const { name: other } = …` */
const isTakenOut = node =>
    ts.isBindingElement(node.parent) &&
    ts.isObjectBindingPattern(node.parent.parent) &&
    (node.parent.propertyName ?? node.parent.name) === node

/** A text that names a member or an import, such as `a['name']`. */
function isNameAsText(node) {
    if (!ts.isStringLiteralLike(node)) return false
    const { parent } = node
    if (ts.isElementAccessExpression(parent)) return parent.argumentExpression === node
    return (
        isKey(node) ||
        isTakenOut(node) ||
        ts.isComputedPropertyName(parent) ||
        ts.isImportSpecifier(parent) ||
        ts.isExportSpecifier(parent)
    )
}

/** The names that this file has for `serverRead` of the adapter. */
function adapterNames(file, source) {
    return source.statements
        .filter(ts.isImportDeclaration)
        .filter(({ moduleSpecifier }) => moduleOf(file, moduleSpecifier) === ADAPTER)
        .flatMap(({ importClause }) => importClause?.namedBindings?.elements ?? [])
        .filter(({ propertyName, name }) => (propertyName ?? name).text === 'serverRead')
        .map(({ name }) => name.text)
}

/** `db.read(read => …)`, where the function gives its `read` only to `serverRead`. */
function isAdapted(call, adapters) {
    const [run] = call.arguments
    if (!run || !ts.isArrowFunction(run)) return false
    const [parameter, ...others] = run.parameters
    if (!parameter) return true
    const { name, dotDotDotToken } = parameter
    if (others.length > 0 || dotDotDotToken || !ts.isIdentifier(name)) return false
    const isSound = node => {
        if (ts.isIdentifier(node) && node.text === name.text && !isAccess(node) && !isKey(node)) {
            const { parent } = node
            return (
                ts.isCallExpression(parent) &&
                parent.arguments.includes(node) &&
                adapters.includes(parent.expression.text)
            )
        }
        return !ts.forEachChild(node, child => !isSound(child))
    }
    return isSound(run.body)
}

/** The node is a permitted use of a tag. */
function mayNameTag(file, node) {
    const { parent } = node
    if (!ts.isIdentifier(node)) return false
    if (isIn(file, PLACES.definition) && ts.isVariableDeclaration(parent))
        return parent.name === node
    if (isIn(file, PLACES.serverRead) && isAccess(node)) return true
    if (!isIn(file, PLACES.tags)) return false
    if (ts.isTaggedTemplateExpression(parent)) return parent.tag === node
    if (ts.isImportSpecifier(parent)) {
        const { moduleSpecifier } = parent.parent.parent.parent
        return !parent.propertyName && moduleOf(file, moduleSpecifier) === FRAGMENT
    }
    return (
        ts.isPropertyAccessExpression(parent) &&
        parent.expression === node &&
        parent.name.text === 'join' &&
        isCalled(parent)
    )
}

/** The node is a permitted use of the member `read`. The engine has a read of its own, such as in `run.read.all(…)`. */
function mayNameRead(file, node, adapters) {
    if (isIn(file, PLACES.serverRead)) return true
    if (!isAccess(node)) return false
    const access = node.parent
    if (isCalled(access)) return isAdapted(access.parent, adapters)
    return (
        ts.isPropertyAccessExpression(access.parent) &&
        access.parent.expression === access &&
        READ_METHODS.has(access.parent.name.text)
    )
}

/** The node makes one object of all names of a module. */
function isWholeModule(node) {
    if (ts.isImportDeclaration(node)) {
        const names = node.importClause?.namedBindings
        return names !== undefined && ts.isNamespaceImport(names)
    }
    if (ts.isExportDeclaration(node))
        return !node.exportClause || ts.isNamespaceExport(node.exportClause)
    return ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
}

/** The problems of one file, each with its line. `file` is the path from the root of the app. */
export function sqlTextProblems(file, text) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const adapters = adapterNames(file, source)
    const problems = []
    const add = (node, problem) => {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
        problems.push(`${file}:${line + 1}: ${problem}`)
    }

    function checkName(node) {
        const { text } = node
        if (TAGS.has(text) && !mayNameTag(file, node))
            add(node, `it uses \`${text}\` in a way or in a file that PLACES does not have`)
        const isMember = isAccess(node) || isTakenOut(node) || isNameAsText(node)
        if (!isMember || isKey(node)) return
        if (text === 'raw') add(node, 'it uses `raw`')
        if (text === 'read' && !mayNameRead(file, node, adapters))
            add(node, 'it uses `read` in another way than db.read(read => … serverRead(read) …)')
    }

    function checkModule(node) {
        if (!isWholeModule(node)) return
        const path = moduleOf(file, node.moduleSpecifier ?? node.arguments?.[0])
        if (path === FRAGMENT || path === undefined)
            add(node, 'it gives the names of a module as one object. Import each tag by its name')
    }

    /** `text` has the characters of the escapes too, such as `\u{feff}`. */
    function checkTemplate({ template }) {
        const pieces = ts.isTemplateExpression(template)
            ? [template.head, ...template.templateSpans.map(({ literal }) => literal)]
            : [template]
        for (const piece of pieces) {
            if (!PLAIN.test(piece.text) || COMMENT.test(piece.text))
                add(piece, 'the text of a template is printable ASCII with no comment')
        }
    }

    const visit = node => {
        if (ts.isIdentifier(node) || isNameAsText(node)) checkName(node)
        if (ts.isTaggedTemplateExpression(node)) checkTemplate(node)
        checkModule(node)
        ts.forEachChild(node, visit)
    }
    visit(source)
    return problems
}

function main() {
    const files = globSync(`${REPORTS}/**/*.ts`, { cwd: APP_DIR })
        .filter(file => !file.endsWith('.test.ts'))
        .sort()
    if (files.length === 0) throw new Error(`no file in ${REPORTS}`)
    const problems = files.flatMap(file =>
        sqlTextProblems(file, readFileSync(join(APP_DIR, file), 'utf8'))
    )
    for (const problem of problems) console.log(problem)
    if (problems.length > 0) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
