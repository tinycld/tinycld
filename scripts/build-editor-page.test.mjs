import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
    linkSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Window } from 'happy-dom'
import { buildEditorPage, editorPageHtml, findEditorPages, pageIn } from './build-editor-page.mjs'

const APP = join(import.meta.dirname, '..')
const CORE_PAGE = pageIn(join(APP, 'packages/core/client/internal/editor-page'))
const HTML =
    '<!DOCTYPE html><html><head><meta charset="UTF-8" /></head><body><div id="root"></div><script src="entry.ts"></script></body></html>'

let directory

before(() => {
    directory = mkdtempSync(join(tmpdir(), 'editor-page-'))
})
after(() => rmSync(directory, { recursive: true, force: true }))

function pageOf(name, { html = HTML, script = '' }) {
    const entryHtml = join(directory, `${name}.html`)
    const entryScript = join(directory, `${name}.ts`)
    writeFileSync(entryHtml, html)
    writeFileSync(entryScript, script)
    return { entryHtml, entryScript, outFile: join(directory, `${name}.generated.ts`) }
}

const inlineScript = html => /<script>([\s\S]*)<\/script>/.exec(html)[1]

test('core has its page in the form of a package, below internal/', () => {
    const { pages } = findEditorPages(APP)
    assert.ok(pages.some(({ outFile }) => outFile === CORE_PAGE.outFile))
})

test('the page is one file, and names no file of this machine', async () => {
    const html = await editorPageHtml(CORE_PAGE)
    assert.match(html, /<div id="root">/)
    assert.doesNotMatch(html, /<script[^>]*\ssrc=/)
    assert.doesNotMatch(html, /<link[^>]*\shref=/)
    assert.ok(!html.includes(process.cwd()))
    assert.ok(!html.includes('node_modules'))
})

test('two builds give the same text', async () => {
    const page = pageOf('twice', { script: 'console.log("same")' })
    const { outFile, bytes } = await buildEditorPage(page)
    const first = readFileSync(outFile, 'utf8')
    await buildEditorPage(page)
    assert.equal(readFileSync(outFile, 'utf8'), first)
    const { editorHtml } = await import(outFile)
    assert.equal(Buffer.byteLength(editorHtml), bytes)
})

test('a page that did not change is not written, and one that changed is', async () => {
    const page = pageOf('same', { script: 'console.log("one")' })
    await buildEditorPage(page)
    const past = new Date(1000)
    utimesSync(page.outFile, past, past)
    await buildEditorPage(page)
    assert.deepEqual(statSync(page.outFile).mtime, past)
    pageOf('same', { script: 'console.log("two")' })
    await buildEditorPage(page)
    assert.match(readFileSync(page.outFile, 'utf8'), /two/)
})

test('a reader never sees a half file, and two builds at one time leave only the page', async () => {
    const page = pageOf('two-writers', { script: 'console.log("new")' })
    writeFileSync(page.outFile, 'old')
    // The old file stays whole behind this second name when the new one takes its place
    const old = join(directory, 'two-writers.old')
    linkSync(page.outFile, old)
    await Promise.all([buildEditorPage(page), buildEditorPage(page)])
    assert.equal(readFileSync(old, 'utf8'), 'old')
    assert.match(readFileSync(page.outFile, 'utf8'), /new/)
    const files = readdirSync(directory).filter(name => name.startsWith('two-writers'))
    assert.deepEqual(files.sort(), [
        'two-writers.generated.ts',
        'two-writers.html',
        'two-writers.old',
        'two-writers.ts',
    ])
})

// The page of a package that does not exist. It imports core by name, as a file of a feature does.
const PACKAGE_ENTRY = `
import { buildRichEditorExtensions, EditorImage, getEditorMarkdown } from '@tinycld/core/client/lib/editor/rich/extensions'
import { Editor } from '@tiptap/core'

const InlineImage = EditorImage.extend({ inline: true, group: 'inline' })
const editor = new Editor({
    element: document.getElementById('root'),
    extensions: buildRichEditorExtensions({ imageNode: InlineImage }),
    content: 'one ![Cat](/a) two',
    contentType: 'markdown',
})
window.result = { html: editor.getHTML(), markdown: getEditorMarkdown(editor) }
`

test('the page of a package can have an image node of its own', async () => {
    symlinkSync(join(APP, 'node_modules'), join(directory, 'node_modules'))
    const html = await editorPageHtml(pageOf('package', { script: PACKAGE_ENTRY }))
    // The warning is about a script of another person, and this one is ours
    const settings = {
        enableJavaScriptEvaluation: true,
        suppressInsecureJavaScriptEnvironmentWarning: true,
    }
    const window = new Window({ settings })
    try {
        window.document.body.innerHTML = '<div id="root"></div>'
        window.eval(inlineScript(html))
        const { html: written, markdown } = window.result
        assert.equal(written, '<p>one <img src="/a" alt="Cat"> two</p>')
        assert.equal(markdown, 'one ![Cat](/a) two')
    } finally {
        await window.happyDOM.close()
    }
})

test('the page runs only its own script, and loads nothing but images', async () => {
    const html = await editorPageHtml(pageOf('policy', { script: 'console.log("ä")' }))
    const policy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)[1]
    const hash = createHash('sha256').update(inlineScript(html)).digest('base64')
    assert.ok(policy.includes("default-src 'none'"))
    assert.ok(policy.includes(`script-src 'sha256-${hash}'`))
    assert.match(policy, /img-src [^;]*https:/)
    assert.doesNotMatch(policy, /script-src[^;]*unsafe/)
    assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script>'))
})

test('the code keeps each dollar sign', async () => {
    const script = 'console.log("x$&/y", "$$typeof", "$1", "$`")'
    const html = await editorPageHtml(pageOf('dollar', { script }))
    for (const text of ['x$&/y', '$$typeof', '$1', '$`']) {
        assert.ok(inlineScript(html).includes(text), text)
    }
})

test('a text in the code does not end the script', async () => {
    const script = 'console.log("</script>", "</SCRIPT >", "<!--")'
    const html = await editorPageHtml(pageOf('end', { script }))
    assert.equal(html.match(/<\/script/gi).length, 1)
    assert.ok(!html.includes('<!--'))
})

test('a page with no script tag or no head is refused', async () => {
    const noScript = pageOf('no-script', { html: '<html><head></head><body></body></html>' })
    await assert.rejects(editorPageHtml(noScript), /<script src=/)
    const noHead = pageOf('no-head', { html: '<script src="a.ts"></script>' })
    await assert.rejects(editorPageHtml(noHead), /<head>/)
})

test('a warning of the build is a failure, with its file', async () => {
    const page = pageOf('warning', {
        script: 'const x = globalThis.x; console.log(typeof x === "strin")',
    })
    await assert.rejects(editorPageHtml(page), /warning\.ts:1:\d+: .*strin/)
})
