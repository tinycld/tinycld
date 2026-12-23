import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { buildEditorPage, CORE_PAGE, editorPageHtml } from './build-editor-page.mjs'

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

test('the file of core is current', async () => {
    const html = await editorPageHtml(CORE_PAGE)
    const kept = readFileSync(CORE_PAGE.outFile, 'utf8')
    assert.ok(
        kept.includes(JSON.stringify(html)),
        'The page of the editor changed. Run `node scripts/build-editor-page.mjs`, and commit page.generated.ts.'
    )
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

test('a warning of the build is a failure', async () => {
    const page = pageOf('warning', {
        script: 'const x = globalThis.x; console.log(typeof x === "strin")',
    })
    await assert.rejects(editorPageHtml(page), /strin/)
})
