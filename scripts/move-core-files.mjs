// The codemod of one move: it gives `packages/core/` its folders `client/`, `server/` and `shared/`.
//   node scripts/move-core-files.mjs <list> <new folder>...
// Each line of the list has the old and the new path of a file, from `packages/core/`. The command moves the files whose
// new path is in one of the folders and in no deeper `internal/` that the command does not name. It corrects each import
// of them, and each full path of them in the documents and the comments.
import './node-version.mjs'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, posix } from 'node:path'
import { replaceModuleTexts } from './rewrite-core-imports.mjs'

const HOME = 'packages/core/'
const NAME = '@tinycld/core/'
const SOURCE = /\.(ts|tsx|mjs)$/
const ENDS = ['', '.ts', '.tsx', '.web.ts', '.web.tsx', '.native.ts', '.native.tsx']
const PLATFORM_ENDS = ['.android.ts', '.android.tsx', '.ios.ts', '.ios.tsx']
const ALL_ENDS = [...ENDS, ...PLATFORM_ENDS]
const INDEXES = ALL_ENDS.slice(1).map(end => `/index${end}`)
const DOCUMENTS = [
    'CLAUDE.md',
    'CONTRIBUTING.md',
    'CONVERSION.md',
    'FERROBASE-GAPS.md',
    'docs/keyboard-shortcuts.md',
    'docs/overlays.md',
    'docs/v1/README.md',
    'docs/v1/native-modules.md',
    'docs/v1/native-trial.md',
    'docs/v1/test-harness.md',
    'docs/v1/workspace.md',
    'scripts/import-texts.txt',
]
// They have old texts on purpose
const SKIPPED = /^scripts\/(move-core-files|rewrite-core-imports)/

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
const [list, ...folders] = process.argv.slice(2)
const moves = new Map(
    readFileSync(list, 'utf8')
        .trim()
        .split('\n')
        .map(line => line.split(' ').map(path => HOME + path))
        .filter(([, to]) => folders.includes(folderOf(to)))
)
const tracked = git('ls-files', 'app', 'lib', 'packages/core', 'tests', 'scripts', '*.ts').split(
    '\n'
)
const files = new Set(
    tracked.filter(file => SOURCE.test(file) && !/^legacy\//.test(file) && !SKIPPED.test(file))
)

function folderOf(path) {
    return /^packages\/core\/(\w+(\/internal)?)/.exec(path)[1]
}

/** The file that a path with no extension names, and the part of its name that the path does not have. */
function targetOf(path) {
    const end = [...ALL_ENDS, ...INDEXES].find(candidate => files.has(path + candidate))
    return end === undefined ? undefined : { file: path + end, end }
}

const moved = file => moves.get(file) ?? file
const without = (path, end) => (end === '' ? path : path.slice(0, -end.length))

function relativeText(from, to) {
    const text = posix.relative(dirname(from), to)
    return text.startsWith('.') ? text : `./${text}`
}

function newText(text, file) {
    const isName = text.startsWith(NAME)
    if (!isName && !text.startsWith('.')) return
    const path = isName ? HOME + text.slice(NAME.length) : posix.join(dirname(file), text)
    const target = targetOf(path)
    if (!target || (moved(file) === file && moved(target.file) === target.file)) return
    const now = without(moved(target.file), target.end)
    return isName ? NAME + now.slice(HOME.length) : relativeText(moved(file), now)
}

// A full path in a text: `packages/core/lib/x.ts`, `packages/core/lib/x` or `@tinycld/core/lib/x`
function withNewPaths(text) {
    return text.replace(/(packages\/core\/|@tinycld\/core\/)([\w./-]*\w)/g, (all, home, path) => {
        const target = targetOf(HOME + path)
        if (!target || moved(target.file) === target.file) return all
        return home + without(moved(target.file), target.end).slice(HOME.length)
    })
}

const changed = []
for (const file of [...files, ...DOCUMENTS]) {
    const before = readFileSync(file, 'utf8')
    const isDocument = !SOURCE.test(file)
    const after = withNewPaths(
        isDocument ? before : replaceModuleTexts(before, file, text => newText(text, file))
    )
    if (after !== before) changed.push([file, after])
}
for (const [from, to] of moves) {
    mkdirSync(dirname(to), { recursive: true })
    git('mv', from, to)
}
for (const [file, text] of changed) writeFileSync(moved(file), text)

// The order of the imports is by their texts
const sources = changed.map(([file]) => moved(file)).filter(file => SOURCE.test(file))
execFileSync('node_modules/.bin/biome', ['check', '--write', ...sources], { stdio: 'inherit' })
console.log(`${moves.size} files moved, ${changed.length} files changed`)
