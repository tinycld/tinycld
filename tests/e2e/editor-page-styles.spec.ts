/**
 * The page of the native editor is a document of its own and has no CSS reset, but the web editor and the read view have
 * the one of Tailwind. A margin that a browser gives by itself would move the text on a phone when the edit opens. This
 * loads the built page (`node scripts/build-editor-page.mjs`) in the browser, and compares it with the same page with the
 * reset. No device runs here: the web view of a phone is not covered.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { editorHtml } from '../../packages/core/client/internal/editor-page/page.generated'
import { expect, test } from './harness/test'

const PICTURE = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20'/>`
const QUOTE = '<blockquote><p>quote</p><p>more</p></blockquote>'
const HEADINGS = [1, 2, 3, 4, 5, 6].map(level => `<h${level}>head</h${level}>`).join('')
const BLOCKS = [
    QUOTE,
    '<p>text <code>code</code> <a href="#">link</a> <strong>bold</strong> <em>slant</em></p>',
    QUOTE,
    HEADINGS,
    '<ul><li><p>one</p><ul><li><p>two</p></li></ul></li></ul>',
    '<ol><li><p>one</p></li></ol>',
    '<pre><code>code</code></pre>',
    '<hr>',
    '<table><tbody><tr><th><p>a</p></th></tr><tr><td><p>b</p></td></tr></tbody></table>',
    `<img src="${PICTURE}">`,
    '<p>end</p>',
]

test('the page of the native editor places each block as the web does', async ({ page }) => {
    await page.setContent(editorHtml)
    // Each kind also as the first block, which has no space above it
    const places = () =>
        page.evaluate(async blocks => {
            const root = document.getElementById('root') ?? document.body
            const all: string[] = []
            for (const html of [blocks.join(''), ...blocks]) {
                root.innerHTML = `<div><div class="ProseMirror">${html}</div></div>`
                await Promise.all([...root.querySelectorAll('img')].map(image => image.decode()))
                for (const element of root.querySelectorAll('.ProseMirror *')) {
                    const { x, y, width, height } = element.getBoundingClientRect()
                    all.push(`${element.tagName} ${x} ${y} ${width} ${height}`)
                }
            }
            return all
        }, BLOCKS)

    const native = await places()
    const reset = readFileSync(
        createRequire(import.meta.url).resolve('tailwindcss/preflight.css'),
        'utf8'
    )
    // In the layer in which the app has it, so that the sheet of the editor wins, as on the web
    await page.addStyleTag({ content: `@layer base { ${reset} }` })
    expect(native).toEqual(await places())
})
