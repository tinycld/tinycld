// Builds the pages of the native text editors: each is one HTML text with its script inside, which a web view shows. The
// bundler of the app cannot make them.
//   node scripts/build-editor-page.mjs
// A package that has `index.html` and `entry.ts` in `client/editor-page/` gets `page.generated.ts` beside them, and git
// ignores that file. Core has the same files one level lower, in `client/internal/`. Nobody has to run this by hand:
// `pnpm install`, `check`, `e2e`, `prove-imports.mjs` and `clone-features.mjs` do, and `dev` watches the sources.
import './node-version.mjs'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { build, context } from 'esbuild'

const APP = resolve(import.meta.dirname, '..')
const PLACES = ['client/editor-page', 'client/internal/editor-page']
const HTML = 'index.html'
const SCRIPT = 'entry.ts'

const SCRIPT_TAG = /<script\s[^>]*src=["'][^"']+["'][^>]*>\s*<\/script>/i

export const pageIn = directory => ({
    entryHtml: join(directory, HTML),
    entryScript: join(directory, SCRIPT),
    outFile: join(directory, 'page.generated.ts'),
})

function packagesOf(appDir) {
    const packages = join(appDir, 'packages')
    return existsSync(packages) ? readdirSync(packages).sort() : []
}

/** The pages of all packages. A problem is a directory with only one of the two files. */
export function findEditorPages(appDir) {
    const pages = []
    const problems = []
    const directories = packagesOf(appDir).flatMap(name =>
        PLACES.map(place => join('packages', name, place))
    )
    for (const directory of directories) {
        const missing = [HTML, SCRIPT].filter(file => !existsSync(join(appDir, directory, file)))
        if (missing.length === 0) pages.push(pageIn(join(appDir, directory)))
        if (missing.length === 1) {
            problems.push(`${directory} has no ${missing[0]}: an editor page needs both files`)
        }
    }
    return { pages, problems }
}

/** The directory of each package by its npm name: the `exports` of a package have no file extension for esbuild. */
function namesOf(appDir) {
    const files = packagesOf(appDir)
        .map(name => join(appDir, 'packages', name, 'package.json'))
        .filter(existsSync)
    const entries = files.map(file => [JSON.parse(readFileSync(file, 'utf8')).name, dirname(file)])
    return Object.fromEntries(entries.filter(([name]) => name))
}

const optionsOf = ({ entryScript }, appDir) => ({
    entryPoints: [entryScript],
    // The output holds no path of the machine
    absWorkingDir: appDir,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
    jsx: 'automatic',
    // Not the one of a feature: it extends a file that is not there before the first `ferrobase types`
    tsconfig: join(appDir, 'tsconfig.json'),
    alias: namesOf(appDir),
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
    write: false,
})

const lineOf = ({ text, location }) =>
    location ? `${location.file}:${location.line}:${location.column}: ${text}` : text

/** The script of the page, in one text that can stand in a script element. */
function scriptOf({ errors, warnings, outputFiles }) {
    const problems = [...errors, ...warnings]
    if (problems.length > 0) throw new Error(problems.map(lineOf).join('\n'))
    // Each of these would change how the HTML parser reads the rest of the script
    return outputFiles[0].text.replaceAll(/<\/(?=script)/gi, '<\\/').replaceAll('<!--', '<\\!--')
}

/** Only the script of the page runs. The styles come from the script, and the text can have images of any address. */
const policyOf = script =>
    [
        "default-src 'none'",
        `script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`,
        "style-src 'unsafe-inline'",
        'img-src https: http: data: blob:',
        "base-uri 'none'",
        "form-action 'none'",
    ].join('; ')

/** The page with the script of `result`, which is a result of esbuild. */
function htmlOf(entryHtml, result) {
    const script = scriptOf(result)
    const html = readFileSync(entryHtml, 'utf8')
    if (!SCRIPT_TAG.test(html)) throw new Error(`${entryHtml} has no <script src="…"></script>`)
    if (!html.includes('<head>')) throw new Error(`${entryHtml} has no <head>`)
    const policy = `<meta http-equiv="Content-Security-Policy" content="${policyOf(script)}" />`
    // Functions, because `$&` and the like in a text have a meaning, and the script has them
    return html
        .replace(SCRIPT_TAG, () => `<script>${script}</script>`)
        .replace('<head>', () => `<head>${policy}`)
}

export async function editorPageHtml(page, appDir = APP) {
    return htmlOf(page.entryHtml, await build(optionsOf(page, appDir)))
}

/** Gives true when it wrote the file. A write with no change would make a running `ferrobase dev` build again. */
function writePage({ outFile }, html) {
    const source = `// scripts/build-editor-page.mjs writes this file.\nexport const editorHtml: string = ${JSON.stringify(html)}\n`
    if (existsSync(outFile) && readFileSync(outFile, 'utf8') === source) return false
    replace(outFile, source)
    return true
}

/** Writes a TypeScript file with the page as `editorHtml`. */
export async function buildEditorPage(page, appDir = APP) {
    const html = await editorPageHtml(page, appDir)
    writePage(page, html)
    return { outFile: page.outFile, bytes: Buffer.byteLength(html) }
}

/** With another name first: two scripts can write the file at one time, and a build can read it then. */
function replace(file, text) {
    const temporary = `${file}.${randomUUID()}.tmp`
    try {
        writeFileSync(temporary, text)
        renameSync(temporary, file)
    } finally {
        rmSync(temporary, { force: true })
    }
}

/** A feature is a repo of its own, so the `.gitignore` of the app does not hold for it. */
function ignoreProblem(appDir, { outFile }) {
    const { status } = spawnSync('git', ['check-ignore', '-q', '--', basename(outFile)], {
        cwd: dirname(outFile),
    })
    // 128 is the answer outside a repo, where nobody can commit the file
    if (status !== 1) return []
    const [name, ...inside] = relative(join(appDir, 'packages'), outFile).split(sep)
    return [`packages/${name}/.gitignore needs this line: /${inside.join('/')}*`]
}

/** Builds the page of each package. One wrong page does not stop the others: the error at the end has each problem. */
export async function buildEditorPages(appDir = APP) {
    const { pages, problems } = findEditorPages(appDir)
    const built = []
    for (const page of pages) {
        try {
            built.push(await buildEditorPage(page, appDir))
        } catch (error) {
            problems.push(error.message)
        }
        problems.push(...ignoreProblem(appDir, page))
    }
    if (problems.length > 0) throw new Error(problems.join('\n'))
    return built
}

/** Builds one page now and after each change of a file that it reads. Gives the function that ends this. */
function watchPage(page, appDir, say) {
    const name = relative(appDir, page.outFile)
    let isWrong = false
    // Not async: a Ctrl+C also stops esbuild, and an answer to it after that would be an error that nobody catches
    const write = result => {
        try {
            const isWritten = writePage(page, htmlOf(page.entryHtml, result))
            if (isWritten || isWrong) say(`${name}: built`)
            isWrong = false
        } catch (error) {
            isWrong = true
            say(`${name} is not built, and the last page stays:\n${error.message}`)
        }
    }
    const plugin = {
        name: 'editor-page',
        setup({ onResolve, onEnd }) {
            // esbuild sees what the script imports. The HTML is no part of that, and it takes `watchFiles` only with a path
            onResolve({ filter: /entry\.ts$/ }, ({ kind, path }) =>
                kind === 'entry-point' ? { path, watchFiles: [page.entryHtml] } : undefined
            )
            onEnd(write)
        },
    }
    const start = async () => {
        const watched = await context({ ...optionsOf(page, appDir), plugins: [plugin] })
        await watched.watch()
        return watched
    }
    const started = start().catch(error => {
        say(`${name} is not watched. Start again after the correction:\n${error.message}`)
    })
    return async () => (await started)?.dispose()
}

/**
 * For `pnpm run dev`: keeps the page of each package current, also one that is made later, until `stop`. It needs no
 * process of ours: esbuild runs as a child of this one, and it ends by itself when this one is gone, also after a kill.
 */
export function watchEditorPages(appDir = APP, { print = console.error, lookEvery = 1000 } = {}) {
    const ends = new Map()
    let shown = ''
    let isStopped = false
    const say = text => {
        if (!isStopped) print(text)
    }

    function look() {
        const { pages, problems } = findEditorPages(appDir)
        const files = new Set(pages.map(({ outFile }) => outFile))
        for (const [outFile, end] of ends) {
            if (files.has(outFile)) continue
            ends.delete(outFile)
            end()
        }
        for (const page of pages) {
            if (!ends.has(page.outFile)) ends.set(page.outFile, watchPage(page, appDir, say))
        }
        const text = problems.join('\n')
        if (text !== '' && text !== shown) say(text)
        shown = text
    }

    look()
    const timer = setInterval(look, lookEvery)
    return {
        async stop() {
            isStopped = true
            clearInterval(timer)
            await Promise.all([...ends.values()].map(end => end()))
        },
    }
}

if (import.meta.main) {
    try {
        for (const { outFile, bytes } of await buildEditorPages()) {
            console.log(`${relative(APP, outFile)}: ${bytes} bytes`)
        }
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
