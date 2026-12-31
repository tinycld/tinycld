// The words of core and of each feature, and the links to the help topics. TypeScript and Biome check neither.
//   node scripts/app-text.mjs              core and each feature in packages/
//   node scripts/app-text.mjs <feature>…
import { execFileSync } from 'node:child_process'
import { existsSync, globSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { OUTSIDE_WORDS } from './outside-words.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const CHECKED = /\.(ts|tsx|md|json|sql|html|css|mjs)$/
// `legacy/` is the old code, which no build takes. The two files of `scripts/` have the list of the words and its test
const NOT_CHECKED =
    /(^|\/)(legacy|node_modules|test-results|playwright-report)\/|^scripts\/(outside-words|app-text\.test)\.mjs$|(^|\/)(pnpm-lock[^/]*|package-lock\.json)$/
/** What a feature with no git has of a build. Git ignores them elsewhere. */
const BUILT = ['node_modules', 'build', 'dist', 'tmp']
/** A test can hold a link to a topic that is not there. */
const TEST = /(^|\/)(tests|testdata)\/|\.(test|spec)\./

const HELP_FILE = /(^|\/)help\/[^/]+\.md$/
/** A product whose name holds a word of the list. */
const PRODUCTS = /openrouter/gi
/** The client has a router too, so this word is refused only in the text that a person reads in the app. */
const IN_CODE = /router/i

/** A link of a topic, `openHelp(…)`, and the props and fields that give a topic id. */
const TOPIC_LINK =
    /(?:openHelp\(\s*|\b(?:help|topic|helpTopic)=\s*\{?\s*|\bhelpTopic:\s*|help:\/\/)(['"`]?)([a-z][a-z0-9-]*):([a-z0-9-]+)\1/g
const EXAMPLE_HOST = /\b(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|tinycld\.org)\b/i
/** The words of a line that gives the address of our server, and not of a website of the reader. */
const SERVER =
    /\b(imap|smtp|caldav|carddav|webdav|server (address|name)|address of (the|your) server)\b/i
/** A help topic or code: a document can show a link of a package that does not exist. */
const HAS_LINKS = /\.(ts|tsx)$|(^|\/)help\/[^/]+\.md$/
const OTHER_KEYS = /\b(Ctrl|Cmd)\b/

/**
 * `topics` has the topic ids of each package whose help files are here, and `permitted` has the packages that this one
 * can link to.
 */
export function textProblems(file, text, { topics, permitted }) {
    const problems = []
    const add = (line, problem) => problems.push(`${file}:${line}: ${problem}`)
    const isHelp = HELP_FILE.test(file)

    // The whole text, because an id can be on the line after the call
    const links = HAS_LINKS.test(file) && !TEST.test(file) ? text.matchAll(TOPIC_LINK) : []
    for (const match of links) {
        const [whole, , owner, id] = match
        const number = text.slice(0, match.index + whole.length).split('\n').length
        if (!permitted.includes(owner))
            add(number, `the topic \`${owner}:${id}\` is of a package that can be absent`)
        else if (topics[owner] && !topics[owner].includes(id))
            add(number, `there is no help topic \`${owner}:${id}\``)
    }

    for (const [index, line] of text.split('\n').entries()) {
        const number = index + 1
        const words = line.replace(PRODUCTS, '').match(new RegExp(OUTSIDE_WORDS, 'gi')) ?? []
        const found = words.find(word => isHelp || !IN_CODE.test(word))
        if (found) add(number, `\`${found}\` names something outside this repo`)
        if (!isHelp) continue
        if (EXAMPLE_HOST.test(line) && SERVER.test(line))
            add(number, 'write `{{server-host}}` for the address of the server')
        if (OTHER_KEYS.test(line.replace(/`[^`]*`/g, '')))
            add(number, 'write a shortcut with `⌘`, `⇧` and `⌥`')
    }
    return problems
}

/** The peers that the manifest requires: an optional one can be absent. */
export function requiredPeers(manifest) {
    const versions = manifest.match(/peerVersions:\s*\{([^}]*)\}/)?.[1] ?? ''
    const optional = manifest.match(/optionalPeers:\s*\[([^\]]*)\]/)?.[1] ?? ''
    const names = [...versions.matchAll(/['"]?([\w-]+)['"]?\s*:/g)].map(match => match[1])
    return names.filter(name => !new RegExp(`['"]${name}['"]`).test(optional))
}

const topicsIn = dir => globSync('help/*.md', { cwd: dir }).map(file => file.slice(5, -3))

/** The files that git does not ignore, new ones too. */
function gitFiles(dir) {
    const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard']
    return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).split('\0')
}

/** The files of core are those of this repo. A feature in `packages/` is a repo of its own, or a directory with no git. */
export function filesOf(name) {
    if (name === 'core') return gitFiles(APP_DIR)
    const root = `packages/${name}`
    if (existsSync(join(APP_DIR, root, '.git')))
        return gitFiles(join(APP_DIR, root)).map(file => `${root}/${file}`)
    const exclude = path => path.split('/').some(part => BUILT.includes(part))
    return globSync(`${root}/**/*`, { cwd: APP_DIR, exclude })
}

const dirOf = name => join(APP_DIR, 'packages', name)

function problemsOf(name) {
    const manifest = readFileSync(join(dirOf(name), 'manifest.ts'), 'utf8')
    const permitted = [...new Set([name, 'core', ...requiredPeers(manifest)])]
    const here = permitted.filter(peer => existsSync(join(dirOf(peer), 'manifest.ts')))
    const topics = Object.fromEntries(here.map(peer => [peer, topicsIn(dirOf(peer))]))
    return filesOf(name)
        .filter(file => CHECKED.test(file) && !NOT_CHECKED.test(file))
        .filter(file => statSync(join(APP_DIR, file), { throwIfNoEntry: false })?.isFile())
        .flatMap(file =>
            textProblems(file, readFileSync(join(APP_DIR, file), 'utf8'), { topics, permitted })
        )
}

function main(names) {
    const features = globSync('packages/*/manifest.ts', { cwd: APP_DIR }).map(
        file => file.split('/')[1]
    )
    const problems = (names.length > 0 ? names : features.sort()).flatMap(problemsOf)
    for (const problem of problems) console.log(problem)
    if (problems.length > 0) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
    main(process.argv.slice(2))
