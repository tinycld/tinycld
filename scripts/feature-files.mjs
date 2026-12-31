// The files of a feature repo that no other step reads: its `tsconfig.json`, its `.gitignore`, its `package.json`, and
// the files of the old server. The forms are in "Types of a feature" of CONVERSION.md.
//   node scripts/feature-files.mjs              each feature in packages/
//   node scripts/feature-files.mjs <feature>…
import { existsSync, globSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import ts from 'typescript'
import { filesOf } from './app-text.mjs'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const RECIPE = 'CONVERSION.md, "Types of a feature"'

const OLD_FILE = /\.go$|(^|\/)go\.(mod|sum|work)$|(^|\/)pb-(migrations|hooks)\//
const SOURCE = /\.[cm]?[jt]sx?$/
const OLD_MODULE = /^(pbtsdb|pocketbase)(\/|$)/
const EXACT_VERSION = /^\d+\.\d+\.\d+(-[\w.-]+)?(\+[\w.-]+)?$/
/** The fields that install a copy. A peer dependency installs none of its own. */
const INSTALLED = ['dependencies', 'devDependencies', 'optionalDependencies']
/** The members of the workspace, which pnpm links. */
const MEMBER = /^@tinycld\//

/** The two files that the recipe of CONVERSION.md gives: the JSON of `tsconfig.json` and the lines of `.gitignore`. */
export function recipesOf(guide) {
    const blocksOf = kind =>
        [...guide.matchAll(new RegExp(`\`\`\`${kind}\\n([\\s\\S]*?)\`\`\``, 'g'))].map(
            ([, code]) => code
        )
    const tsconfigs = blocksOf('json').filter(code => code.includes('tsconfig.ferrobase.json'))
    const ignores = blocksOf('gitignore')
    if (tsconfigs.length !== 1 || ignores.length !== 1) {
        throw new Error(`CONVERSION.md has not one tsconfig.json and one .gitignore of a feature`)
    }
    return {
        tsconfig: JSON.parse(tsconfigs[0]),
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

function tsconfigProblems(text, recipe) {
    if (text === undefined) return [`tsconfig.json is not there: write that of ${RECIPE}`]
    if (isDeepStrictEqual(jsonOf(text), recipe)) return []
    // Each other option can make the check of the feature weaker, such as `strict: false` or an own `paths`
    return [`tsconfig.json is not that of ${RECIPE}`]
}

function ignoreProblems(text, ignored) {
    const lines = new Set((text ?? '').split('\n').map(line => line.trim().replace(/^\//, '')))
    return ignored
        .filter(line => !lines.has(line.replace(/^\//, '')))
        .map(line => `.gitignore has no line \`${line}\``)
}

function dependencyProblems(text, pinned) {
    const manifest = text === undefined ? undefined : jsonOf(text)
    if (manifest === undefined) return ['package.json is not there, or it is no JSON']
    return INSTALLED.flatMap(field => Object.entries(manifest[field] ?? {}))
        .filter(([name]) => !MEMBER.test(name))
        .flatMap(([name, version]) => {
            if (pinned.has(name))
                return [
                    `package.json: \`${name}\` is a library of the root package.json. A feature does not name it: a second version is a second copy`,
                ]
            if (EXACT_VERSION.test(version)) return []
            return [`package.json: \`${name}\` needs an exact version, not \`${version}\``]
        })
}

/** The old module that a file imports, or undefined. A text in a comment is no import. */
function oldImportOf(source) {
    const { importedFiles } = ts.preProcessFile(source, true, true)
    return importedFiles.map(({ fileName }) => OLD_MODULE.exec(fileName)?.[1]).find(Boolean)
}

/** `files` are the paths from the root of the feature. `read` gives the text of one, or undefined. */
export function featureProblems({ files, read }, { tsconfig, ignored, pinned }) {
    const old = files.flatMap(file => {
        if (OLD_FILE.test(file)) return [`${file} is a file of the old server`]
        if (!SOURCE.test(file)) return []
        const name = oldImportOf(read(file) ?? '')
        return name ? [`${file} imports \`${name}\`, which the app does not have`] : []
    })
    return [
        ...tsconfigProblems(read('tsconfig.json'), tsconfig),
        ...ignoreProblems(read('.gitignore'), ignored),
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
    return featureProblems({ files, read }, rules).map(problem => `${root}: ${problem}`)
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
