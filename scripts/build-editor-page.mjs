// Builds a page of the native text editor: one HTML text with its script inside, which a web view shows.
//   node scripts/build-editor-page.mjs
// writes the page of core, because the bundler of the app cannot make it. Git ignores that file. `pnpm install`, `check`,
// `e2e` and `prove-imports.mjs` run this. Run it yourself after a change of the code of the page while `ferrobase dev`
// runs.
// A feature with a page of its own calls `buildEditorPage` from a script.
import './node-version.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const APP = resolve(import.meta.dirname, '..')
const SOURCE = resolve(APP, 'packages/core/client/internal/lib/editor/rich/webview')

export const CORE_PAGE = {
    entryHtml: resolve(SOURCE, 'index.html'),
    entryScript: resolve(SOURCE, 'entry.ts'),
    outFile: resolve(SOURCE, 'page.generated.ts'),
}

const SCRIPT_TAG = /<script\s[^>]*src=["'][^"']+["'][^>]*>\s*<\/script>/i

/** The script of the page, in one text that can stand in a script element. */
async function scriptOf(entryScript) {
    const { outputFiles, warnings } = await build({
        entryPoints: [entryScript],
        // The output holds no path of the machine
        absWorkingDir: APP,
        bundle: true,
        format: 'iife',
        platform: 'browser',
        target: 'es2020',
        minify: true,
        legalComments: 'none',
        jsx: 'automatic',
        define: { 'process.env.NODE_ENV': '"production"' },
        logLevel: 'silent',
        write: false,
    })
    if (warnings.length > 0) throw new Error(warnings.map(({ text }) => text).join('\n'))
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

export async function editorPageHtml({ entryHtml, entryScript }) {
    const html = readFileSync(entryHtml, 'utf8')
    if (!SCRIPT_TAG.test(html)) throw new Error(`${entryHtml} has no <script src="…"></script>`)
    if (!html.includes('<head>')) throw new Error(`${entryHtml} has no <head>`)
    const script = await scriptOf(entryScript)
    const policy = `<meta http-equiv="Content-Security-Policy" content="${policyOf(script)}" />`
    // Functions, because `$&` and the like in a text have a meaning, and the script has them
    return html
        .replace(SCRIPT_TAG, () => `<script>${script}</script>`)
        .replace('<head>', () => `<head>${policy}`)
}

/** Writes a TypeScript file with the page as `editorHtml`. */
export async function buildEditorPage({ entryHtml, entryScript, outFile }) {
    const html = await editorPageHtml({ entryHtml, entryScript })
    const source = `// scripts/build-editor-page.mjs writes this file.\nexport const editorHtml: string = ${JSON.stringify(html)}\n`
    // A write with no change would make a running `ferrobase dev` build again
    if (!existsSync(outFile) || readFileSync(outFile, 'utf8') !== source) replace(outFile, source)
    return { outFile, bytes: Buffer.byteLength(html) }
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const { outFile, bytes } = await buildEditorPage(CORE_PAGE)
    console.log(`${relative(APP, outFile)}: ${bytes} bytes`)
}
