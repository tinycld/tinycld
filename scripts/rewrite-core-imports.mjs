// Rewrites the old import texts of core to the new ones, in each source file of a directory:
//   node scripts/rewrite-core-imports.mjs <dir>
// A lane runs it one time on the old code of a feature. The texts are in packages/core/exports/ and
// import-texts-testing.txt.
// Exit 1: a text has no new one. The output names it, with the lane that brings it back or what replaces it.
import './node-version.mjs'
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const CORE = '@tinycld/core/'
const NEW_TEXT = /^@tinycld\/core\/(client|server|shared)\//
const MOCKS = new Set(['vi', 'jest'])

const linesOf = content =>
    content
        .split('\n')
        .map(line => line.trim())
        .filter(line => line !== '' && !line.startsWith('#'))

/**
 * Old text to new text. A line has the new text. The old one is the same without the folder of the side, or the second
 * text of the line.
 */
export function coreTexts(content) {
    return new Map(
        linesOf(content).map(line => {
            const [now, old = now.replace(NEW_TEXT, CORE), ...more] = line.split(/\s+/)
            if (more.length > 0) throw new Error(`Not one or two import texts: ${line}`)
            return [old, now]
        })
    )
}

/**
 * Old text with no new one to its reason. The first line of a list is a comment with the lane that brings its texts back.
 * A line has a text, and after it a note.
 */
export function missingTexts(content) {
    const lane = /^# *(\S.*)/.exec(content)?.[1]
    if (!lane) throw new Error('The first line does not name the lane')
    return new Map(
        linesOf(content).map(line => {
            const [, text, note] = /^(\S+)\s*(.*)$/.exec(line)
            return [text, note === '' ? lane : `${lane}: ${note}`]
        })
    )
}

/** The string nodes of a source file that name a module. */
export function moduleTexts(source) {
    const found = []
    const add = node => {
        if (node && ts.isStringLiteralLike(node)) found.push(node)
    }
    const visit = node => {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier)
        else if (ts.isImportTypeNode(node)) add(node.argument.literal)
        else if (ts.isExternalModuleReference(node)) add(node.expression)
        else if (ts.isCallExpression(node) && namesModule(node.expression)) add(node.arguments[0])
        ts.forEachChild(node, visit)
    }
    visit(source)
    // In `vi.importActual<typeof import('x')>('x')` the visit finds the argument before the type
    return found.sort((a, b) => a.getStart() - b.getStart())
}

// `import()`, `require()`, and each function of `vi` and `jest`: `mock`, `doMock`, `importActual` and others
function namesModule(callee) {
    if (callee.kind === ts.SyntaxKind.ImportKeyword) return true
    if (ts.isIdentifier(callee)) return callee.text === 'require'
    if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression)) return false
    return MOCKS.has(callee.expression.text)
}

export function parse(source, file) {
    return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
}

/** `source` with the `text` of each change in place of its characters from `start` to `end`. */
export function applyChanges(source, changes) {
    let result = ''
    let at = 0
    for (const { start, end, text } of changes.toSorted((a, b) => a.start - b.start)) {
        if (start < at) throw new Error(`Two changes overlap at ${start}`)
        result += source.slice(at, start) + text
        at = end
    }
    return result + source.slice(at)
}

/** `source` with `textOf(text, node)` in place of each text that names a module. No answer keeps the text. */
export function replaceModuleTexts(source, file, textOf) {
    const changes = []
    const expected = []
    for (const node of moduleTexts(parse(source, file))) {
        const text = textOf(node.text, node) ?? node.text
        expected.push(text)
        if (text === node.text) continue
        changes.push({ start: node.getStart() + 1, end: node.end - 1, text })
    }
    const result = applyChanges(source, changes)
    const actual = moduleTexts(parse(result, file)).map(node => node.text)
    if (actual.join('\n') !== expected.join('\n')) {
        throw new Error('The new source does not have the new import texts')
    }
    return result
}

export function rewriteCoreImports(source, file, texts) {
    const unknown = []
    const result = replaceModuleTexts(source, file, (text, node) => {
        if (!text.startsWith(CORE) || NEW_TEXT.test(text)) return
        if (texts.has(text)) return texts.get(text)
        const { line } = node.getSourceFile().getLineAndCharacterOfPosition(node.getStart())
        unknown.push({ line: line + 1, text })
    })
    return { source: result, unknown }
}

function main() {
    const scripts = dirname(fileURLToPath(import.meta.url))
    const read = name => readFileSync(join(scripts, name), 'utf8')
    const lists = globSync('../packages/core/exports/*.txt', { cwd: scripts })
    const [dir, ...more] = process.argv.slice(2)
    if (!dir || dir.startsWith('-') || more.length > 0) {
        throw new Error('Usage: node scripts/rewrite-core-imports.mjs <dir>')
    }
    if (!existsSync(dir)) throw new Error(`no directory ${dir}`)
    const texts = new Map(
        [...lists, 'import-texts-testing.txt'].flatMap(list => [...coreTexts(read(list))])
    )
    const missing = globSync('import-texts-missing/*.txt', { cwd: scripts })
    const reasons = new Map(missing.flatMap(list => [...missingTexts(read(list))]))

    const files = globSync('**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}', {
        cwd: resolve(dir),
        exclude: ['**/node_modules/**'],
    }).sort()
    let count = 0
    for (const file of files) {
        const path = join(resolve(dir), file)
        const before = readFileSync(path, 'utf8')
        const { source, unknown } = rewriteCoreImports(before, file, texts)
        if (source !== before) {
            writeFileSync(path, source)
            count += 1
        }
        for (const { line, text } of unknown) {
            console.log(
                `${file}:${line}: ${text}: ${reasons.get(text) ?? 'no file of core has this text'}`
            )
            process.exitCode = 1
        }
    }
    console.log(`${count} ${count === 1 ? 'file' : 'files'} rewritten, of ${files.length}`)
}

if (import.meta.main) {
    try {
        main()
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
