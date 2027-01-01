// The rules of the e2e specs that need a comment of the author, which a plugin of Biome cannot read. A comment is on the
// line above the call, or above a statement around it, such as the whole test:
//   // full load: <why the page loads again>          for a `goto` with another address than '/'
//   // the address is the subject: <what it proves>   for `toHaveURL`
//   // raw write: <why no screen does it>             for a write with a request
//   node scripts/spec-rules.mjs [package]
import { globSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const RULES = {
    goto: {
        marker: 'full load',
        message:
            '`goto` loads the app again. Move in the app with the helpers, or give the reason in `// full load: …`.',
    },
    address: {
        marker: 'the address is the subject',
        message:
            'Wait for what the screen shows, not for the address. When the address is the subject, say so in `// the address is the subject: …`.',
    },
    write: {
        marker: 'raw write',
        message:
            'A spec writes through the UI or the seed. For a setup that no screen can do, give the reason in `// raw write: …`.',
    },
}

const READS = new Set(['GET', 'HEAD', 'OPTIONS'])
const REQUEST_WRITES = new Set(['post', 'put', 'patch', 'delete', 'fetch'])
const ADMIN_WRITES = /^(create|update|delete|remove|set|invite|reset|revoke)/

const textOf = node => (node && ts.isStringLiteralLike(node) ? node.text : undefined)

/** The last name of `a.b.name` or `name`. */
function nameOf(node) {
    if (ts.isPropertyAccessExpression(node)) return node.name.text
    return ts.isIdentifier(node) ? node.text : undefined
}

/** An option `method` that is not a read, such as `{ method: 'POST' }` or `{ method }`. */
function hasWriteMethod(node) {
    if (!ts.isObjectLiteralExpression(node)) return false
    return node.properties.some(property => {
        if (property.name?.text !== 'method') return false
        if (!ts.isPropertyAssignment(property)) return true
        const method = textOf(property.initializer)
        return method === undefined || !READS.has(method.toUpperCase())
    })
}

/** The rule that the call is a case of, or undefined. */
function ruleOf({ expression, arguments: args }) {
    const name = nameOf(expression)
    const owner = ts.isPropertyAccessExpression(expression)
        ? nameOf(expression.expression)
        : undefined
    if (name === 'goto' && owner !== undefined) {
        return textOf(args[0]) === '/' ? undefined : RULES.goto
    }
    if (name === 'toHaveURL') return RULES.address
    if (owner === 'request' && REQUEST_WRITES.has(name)) return RULES.write
    if (owner === 'admin' && ADMIN_WRITES.test(name)) return RULES.write
    if (/^fetch(From)?$/.test(name ?? '') && args.some(hasWriteMethod) && !args.some(isQuery))
        return RULES.write
}

// The data API takes a query with POST: it reads only
const isQuery = node => textOf(node)?.endsWith('/records/query') === true

function hasReason(source, node, marker) {
    const pattern = new RegExp(`^//\\s*${marker}:\\s*\\S`)
    for (let at = node; at !== source; at = at.parent) {
        if (!ts.isStatement(at)) continue
        const comments = ts.getLeadingCommentRanges(source.text, at.getFullStart()) ?? []
        if (comments.some(({ pos, end }) => pattern.test(source.text.slice(pos, end)))) return true
    }
    return false
}

/** The problems of one file, each with its line. */
export function specProblems(file, text) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const problems = []
    const visit = node => {
        const rule = ts.isCallExpression(node) ? ruleOf(node) : undefined
        if (rule && !hasReason(source, node, rule.marker)) {
            // The line of the name of the call, not of the start of a long chain
            const { expression } = node
            const at = ts.isPropertyAccessExpression(expression) ? expression.name : expression
            const { line } = source.getLineAndCharacterOfPosition(at.getStart(source))
            problems.push(`${file}:${line + 1}: ${rule.message}`)
        }
        ts.forEachChild(node, visit)
    }
    visit(source)
    return problems
}

/** The specs and their helpers. The harness is the fixture that they use. */
export function specFiles(appDir, only) {
    const roots =
        only === undefined
            ? ['tests/e2e/**/*.ts', 'packages/*/tests/**/*.ts']
            : [`packages/${only}/tests/**/*.ts`]
    return roots
        .flatMap(pattern => globSync(pattern, { cwd: appDir }))
        .filter(file => !file.startsWith('tests/e2e/harness/'))
        .sort()
}

function main(only) {
    const problems = specFiles(APP_DIR, only).flatMap(file =>
        specProblems(file, readFileSync(join(APP_DIR, file), 'utf8'))
    )
    for (const problem of problems) console.log(problem)
    if (problems.length > 0) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
    main(process.argv[2])
