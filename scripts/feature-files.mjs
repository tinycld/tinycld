// The files of a feature repo that no other step reads: its two `tsconfig.json`, its `.gitignore`, its `package.json`,
// and the files of the old server. The forms are in "Types of a feature" of CONVERSION.md.
//   node scripts/feature-files.mjs              each feature in packages/
//   node scripts/feature-files.mjs <feature>…
import { spawnSync } from 'node:child_process'
import { existsSync, globSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import ts from 'typescript'
import { filesOf } from './app-text.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const RECIPE = 'CONVERSION.md, "Types of a feature"'

const OLD_FILE = /\.go$|(^|\/)go\.(mod|sum|work)$|(^|\/)pb-(migrations|hooks)\//
/** The command line of a feature can stay in Go until G34, as that of core does (`docs/v1/README.md`). */
const OWN_COMMANDS = /^cli\/(.*\.go|(.*\/)?go\.(mod|sum|work))$/
const SOURCE = /\.[cm]?[jt]sx?$/
const OLD_MODULE = /^(pbtsdb|pocketbase)(\/|$)/
const SEMVER = String.raw`\d+\.\d+\.\d+(-[\w.-]+)?(\+[\w.-]+)?`
/** A version, the same of another npm name, or one commit of a GitHub repo. */
const EXACT_VERSIONS = [
    new RegExp(`^${SEMVER}$`),
    new RegExp(`^npm:(@[\\w.-]+/)?[\\w.-]+@${SEMVER}$`),
    /^github:[\w.-]+\/[\w.-]+#[0-9a-f]{40}$/,
]
const INSTALLED = ['dependencies', 'devDependencies', 'optionalDependencies']
/** pnpm installs a peer too (`autoInstallPeers`), so these have a rule of their own for a library of the root. */
const PEERS = 'peerDependencies'
/** The members of the workspace, which pnpm links. */
const MEMBER = /^@tinycld\//

/**
 * The files that the recipe of CONVERSION.md gives: the JSON of `tsconfig.json` and of `tests/tsconfig.json`, and the
 * lines of `.gitignore`.
 */
export function recipesOf(guide) {
    const blocksOf = kind =>
        [...guide.matchAll(new RegExp(`\`\`\`${kind}\\n([\\s\\S]*?)\`\`\``, 'g'))].map(
            ([, code]) => code
        )
    // Each one extends the generated file from its own directory
    const extending = path => blocksOf('json').filter(code => code.includes(`"${path}"`))
    const tsconfigs = extending('./tsconfig.ferrobase.json')
    const testTsconfigs = extending('../tsconfig.ferrobase.json')
    const ignores = blocksOf('gitignore')
    if ([tsconfigs, testTsconfigs, ignores].some(blocks => blocks.length !== 1)) {
        throw new Error(
            'CONVERSION.md has not one tsconfig.json, one tests/tsconfig.json and one .gitignore of a feature'
        )
    }
    return {
        tsconfig: JSON.parse(tsconfigs[0]),
        testsTsconfig: JSON.parse(testTsconfigs[0]),
        ignored: ignores[0].split('\n').filter(line => line !== '' && !line.startsWith('#')),
    }
}

function jsonOf(text) {
    try {
        return JSON.parse(text)
    } catch {
        return undefined
    }
}

function tsconfigProblems(file, text, recipe, source = RECIPE) {
    if (text === undefined) return [`${file} is not there: write that of ${source}`]
    if (isDeepStrictEqual(jsonOf(text), recipe)) return []
    // Each other option can make the check of the feature weaker, such as `strict: false` or an own `paths`
    return [`${file} is not that of ${source}`]
}

const fromRoot = line => line.trim().replace(/^\//, '')

function missingLines(text, ignored) {
    const lines = new Set((text ?? '').split('\n').map(fromRoot))
    return ignored.filter(line => !lines.has(fromRoot(line)))
}

function ignoreProblems(text, ignored) {
    return missingLines(text, ignored).map(line => `.gitignore has no line \`${line}\``)
}

function git(dir, ...args) {
    const { status, stdout, stderr, error } = spawnSync('git', args, {
        cwd: dir,
        encoding: 'utf8',
    })
    if (error) throw error
    if (status > 1) throw new Error(stderr.trim())
    return { status, stdout }
}

/**
 * What only git can tell of a clone: a generated file that is committed, and a later `!` line that takes an entry back.
 * A directory with no repo of its own has neither.
 */
export function gitProblems(dir, ignored) {
    if (!existsSync(join(dir, '.git'))) return []
    const paths = ignored.map(fromRoot)
    const tracked = new Set(git(dir, 'ls-files', '-z').stdout.split('\0'))
    const committed = paths
        .filter(path => tracked.has(path))
        .map(path => `${path} is committed, and \`ferrobase types\` writes it`)
    const ignore = join(dir, '.gitignore')
    const text = existsSync(ignore) ? readFileSync(ignore, 'utf8') : ''
    // A missing line has its own problem
    const missing = new Set(missingLines(text, paths))
    const takenBack = paths
        .filter(path => !missing.has(path))
        .filter(path => git(dir, 'check-ignore', '--no-index', '-q', '--', path).status === 1)
        .map(path => `.gitignore takes \`${path}\` back with a \`!\` line`)
    return [...committed, ...takenBack]
}

/** The library under another name in `npm:<name>@<version>`, which is a copy of its own too. */
const ALIASED = /^npm:((?:@[^/]+\/)?[^@]+)/

function versionProblem(field, name, version, pinned) {
    const aliased = ALIASED.exec(version)?.[1]
    if (pinned.has(aliased)) {
        return `package.json: \`${name}\` is \`${aliased}\` under another name, a library of the root package.json. A feature does not name it: a second version is a second copy`
    }
    if (pinned.has(name)) {
        if (field !== PEERS) {
            return `package.json: \`${name}\` is a library of the root package.json. A feature does not name it: a second version is a second copy`
        }
        if (version === '*') return
        return `package.json: \`${name}\` of ${PEERS} is a library of the root package.json, so it has "*", not \`${version}\``
    }
    if (EXACT_VERSIONS.some(form => form.test(version))) return
    return `package.json: \`${name}\` needs an exact version, not \`${version}\``
}

function dependencyProblems(text, pinned) {
    const manifest = text === undefined ? undefined : jsonOf(text)
    if (manifest === undefined) return ['package.json is not there, or it is no JSON']
    return [...INSTALLED, PEERS].flatMap(field =>
        Object.entries(manifest[field] ?? {})
            .filter(([name]) => !MEMBER.test(name))
            .flatMap(([name, version]) => versionProblem(field, name, version, pinned) ?? [])
    )
}

/** The old module that a file imports, or undefined. A text in a comment is no import. */
function oldImportOf(source) {
    const { importedFiles } = ts.preProcessFile(source, true, true)
    return importedFiles.map(({ fileName }) => OLD_MODULE.exec(fileName)?.[1]).find(Boolean)
}

const FIXTURES = 'tests/fixtures/packages'
const FIXTURES_RECIPE = 'CONVERSION.md, "Fixture packages of a feature"'
// The build of Ferrobase reads the `../../tsconfig.json` of a fixture from its real directory
const FIXTURES_TSCONFIG = { extends: '../../../../tsconfig.json' }

const hasFixtures = files => files.some(file => file.startsWith(`${FIXTURES}/`))

/**
 * With fixtures, the project of the tests leaves them out: they have projects of their own, and in a new clone the files
 * that their types need are not there. `fixtures/packages` is from `tests/`.
 */
function testsTsconfigProblems({ files, read }, recipe) {
    const text = read('tests/tsconfig.json')
    if (!hasFixtures(files)) return tsconfigProblems('tests/tsconfig.json', text, recipe)
    const withoutFixtures = { ...recipe, exclude: [...recipe.exclude, 'fixtures/packages'] }
    return tsconfigProblems('tests/tsconfig.json', text, withoutFixtures, FIXTURES_RECIPE)
}

/** What a feature with fixture packages of its own needs too. `ferrobase types` also writes into those packages. */
function fixtureProblems({ files, read }, ignored) {
    if (!hasFixtures(files)) return []
    const ofFixtures = ignored.map(line => `${FIXTURES}/*/${line}`)
    return [
        ...ignoreProblems(read('.gitignore'), ofFixtures),
        ...tsconfigProblems(
            'tests/fixtures/tsconfig.json',
            read('tests/fixtures/tsconfig.json'),
            FIXTURES_TSCONFIG,
            FIXTURES_RECIPE
        ),
    ]
}

/** `files` are the paths from the root of the feature. `read` gives the text of one, or undefined. */
export function featureProblems({ files, read }, { tsconfig, testsTsconfig, ignored, pinned }) {
    const old = files.flatMap(file => {
        if (OLD_FILE.test(file) && !OWN_COMMANDS.test(file)) {
            return [`${file} is a file of the old server`]
        }
        if (!SOURCE.test(file)) return []
        const name = oldImportOf(read(file) ?? '')
        return name ? [`${file} imports \`${name}\`, which the app does not have`] : []
    })
    return [
        ...tsconfigProblems('tsconfig.json', read('tsconfig.json'), tsconfig),
        ...testsTsconfigProblems({ files, read }, testsTsconfig),
        ...ignoreProblems(read('.gitignore'), ignored),
        ...fixtureProblems({ files, read }, ignored),
        ...dependencyProblems(read('package.json'), pinned),
        ...old,
    ]
}

/** The libraries that the root `package.json` pins. */
export function pinnedOf(appDir) {
    const manifest = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'))
    return new Set(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }))
}

function problemsOf(name, rules) {
    const root = `packages/${name}`
    const dir = join(APP_DIR, root)
    const read = file =>
        existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8') : undefined
    const files = filesOf(name)
        .filter(file => statSync(join(APP_DIR, file), { throwIfNoEntry: false })?.isFile())
        .map(file => file.slice(root.length + 1))
    const problems = [
        ...featureProblems({ files, read }, rules),
        ...gitProblems(dir, rules.ignored),
    ]
    return problems.map(problem => `${root}: ${problem}`)
}

function main(names) {
    const features = globSync('packages/*/manifest.ts', { cwd: APP_DIR })
        .map(file => file.split('/')[1])
        .filter(name => name !== 'core')
    const rules = {
        ...recipesOf(readFileSync(join(APP_DIR, 'CONVERSION.md'), 'utf8')),
        pinned: pinnedOf(APP_DIR),
    }
    const packages = names.length > 0 ? names : features.sort()
    const problems = packages.flatMap(name => problemsOf(name, rules))
    for (const problem of problems) console.log(problem)
    if (problems.length > 0) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
    main(process.argv.slice(2))
