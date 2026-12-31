// The gap numbers of core and of each feature. A comment about a temporary solution names its gap, and each gap number
// in the code and in the documents has a row in FERROBASE-GAPS.md.
//   node scripts/gap-numbers.mjs              core and each feature in packages/
//   node scripts/gap-numbers.mjs <feature>…
import { existsSync, globSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { filesOf } from './app-text.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const GAPS = 'FERROBASE-GAPS.md'

const CODE = /\.(ts|tsx|js|cjs|mjs|grit|css|sql|sh|ya?ml|toml)$/
const CHECKED = new RegExp(`${CODE.source}|\\.(md|json|html)$`)
// `legacy/` is the old code, which no build takes. The test of this script has numbers and comments that are not real
const NOT_CHECKED =
    /(^|\/)(legacy|node_modules|test-results|playwright-report)\/|^scripts\/gap-numbers\.test\.mjs$|^FERROBASE-GAPS\.md$|[-.]lock[-.]/

const NUMBER = /\bG\d{1,3}\b/g
const INTERIM = /\binterims?\b/i
const ROW = /^\|\s*(G\d+)\s*\|/gm

/** The gaps that have a row in a table of the list. */
export const rowsOf = list => new Set([...list.matchAll(ROW)].map(match => match[1]))

/** The comment of a line, and whether the next line continues it. A `//` in a string is taken for a comment. */
function commentOf(line, isOpen) {
    const text = line.trim()
    const block = isOpen ? 0 : text.indexOf('/*')
    if (block >= 0) return { comment: text.slice(block), isOpen: !text.includes('*/', block) }
    const slashes = text.search(/(^|\s)(\/\/|#)/)
    return { comment: slashes < 0 ? '' : text.slice(slashes).trim(), isOpen: false }
}

/** Each comment of the code, with its lines that follow each other joined. */
function commentsOf(text) {
    const comments = []
    let isOpen = false
    let previous
    for (const [index, line] of text.split('\n').entries()) {
        const next = commentOf(line, isOpen)
        isOpen = next.isOpen
        if (next.comment === '') {
            previous = undefined
            continue
        }
        // A comment after code is one of its own: the lines below it do not continue it
        const isAlone = line.trim().startsWith(next.comment)
        if (previous && isAlone) previous.lines.push(next.comment)
        else comments.push({ number: index + 1, lines: [next.comment] })
        previous = isAlone ? (previous ?? comments.at(-1)) : undefined
    }
    return comments
}

export function gapProblems(file, text, rows) {
    const problems = []
    const add = (line, problem) => problems.push(`${file}:${line}: ${problem}`)

    for (const { number, lines } of CODE.test(file) ? commentsOf(text) : []) {
        const comment = lines.join(' ')
        if (!INTERIM.test(comment) || comment.match(NUMBER)) continue
        const at = lines.findIndex(line => INTERIM.test(line))
        add(number + at, `an interim names its gap number of ${GAPS}`)
    }

    for (const [index, line] of text.split('\n').entries()) {
        for (const gap of new Set(line.match(NUMBER))) {
            if (!rows.has(gap)) add(index + 1, `${gap} has no row in ${GAPS}`)
        }
    }
    return problems
}

function problemsOf(name, rows) {
    return filesOf(name)
        .filter(file => CHECKED.test(file) && !NOT_CHECKED.test(file))
        .filter(file => existsSync(join(APP_DIR, file)))
        .flatMap(file => gapProblems(file, readFileSync(join(APP_DIR, file), 'utf8'), rows))
}

function main(names) {
    const rows = rowsOf(readFileSync(join(APP_DIR, GAPS), 'utf8'))
    const features = globSync('packages/*/manifest.ts', { cwd: APP_DIR }).map(
        file => file.split('/')[1]
    )
    const packages = names.length > 0 ? names : features.sort()
    const problems = packages.flatMap(name => problemsOf(name, rows))
    for (const problem of problems) console.log(problem)
    if (problems.length > 0) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
    main(process.argv.slice(2))
