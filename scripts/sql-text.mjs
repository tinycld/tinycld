// The engine of the reports makes SQL from the definition of a user. Its text comes only from a template with a tag of
// `engine/sql/fragment`. This finds the ways around that: a call of a tag as a function, and a use of `raw`.
//   node scripts/sql-text.mjs
import { globSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPORTS = 'packages/core/server/internal/reports'
const TAGS = new Set(['sql', 'storedSql', 'rowsSql'])
// It gives the text of the fragments to the server, and has no text of its own
const ADAPTER = `${REPORTS}/engine/server-read.ts`

/** The problems of one file, each with its line. */
export function sqlTextProblems(file, text) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const problems = []
    const add = (node, problem) => {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
        problems.push(`${file}:${line + 1}: ${problem}`)
    }
    const isTag = node => ts.isIdentifier(node) && TAGS.has(node.text)
    /** `sql`, and `read.sql` */
    const namesTag = node =>
        isTag(node) || (ts.isPropertyAccessExpression(node) && isTag(node.name))
    const visit = node => {
        if (ts.isPropertyAccessExpression(node) && node.name.text === 'raw')
            add(node, 'it uses `raw`')
        if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
            const { text } = node.argumentExpression
            if (text === 'raw' || TAGS.has(text))
                add(node, `it uses \`${text}\` by its name as a text`)
        }
        if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
            const { expression } = node
            // `sql.call`, `sql.apply` and `sql.bind`. `sql.join` takes only fragments
            const isMethod =
                ts.isPropertyAccessExpression(expression) &&
                namesTag(expression.expression) &&
                expression.name.text !== 'join'
            if (namesTag(expression) || isMethod)
                add(node, 'it calls a tag of SQL as a function. Write a template: sql`…`')
            for (const argument of node.arguments ?? []) {
                if (namesTag(argument)) add(argument, 'it gives a tag of SQL to a function')
            }
        }
        if (ts.isVariableDeclaration(node) && node.initializer && namesTag(node.initializer))
            add(node, 'it gives a tag of SQL another name')
        if (ts.isImportSpecifier(node) && node.propertyName && TAGS.has(node.propertyName.text))
            add(node, 'it gives a tag of SQL another name')
        ts.forEachChild(node, visit)
    }
    visit(source)
    return problems
}

function main() {
    const files = globSync(`${REPORTS}/**/*.ts`, { cwd: APP_DIR })
        .filter(file => !file.endsWith('.test.ts') && file !== ADAPTER)
        .sort()
    if (files.length === 0) throw new Error(`no file in ${REPORTS}`)
    const problems = files.flatMap(file =>
        sqlTextProblems(file, readFileSync(join(APP_DIR, file), 'utf8'))
    )
    for (const problem of problems) console.log(problem)
    if (problems.length > 0) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
