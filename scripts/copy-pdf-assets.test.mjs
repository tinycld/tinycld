import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { copyPdfAssets, PDF_ASSETS } from './copy-pdf-assets.mjs'

const VIEWER = resolve(
    import.meta.dirname,
    '../packages/core/client/internal/file-viewer/PdfPages.tsx'
)

let directory

before(() => {
    directory = mkdtempSync(join(tmpdir(), 'pdf-assets-'))
})
after(() => rmSync(directory, { recursive: true, force: true }))

test('the worker has the version that the viewer asks for', () => {
    copyPdfAssets(directory)
    const ofApp = createRequire(import.meta.url)
    const { version } = createRequire(ofApp.resolve('react-pdf'))('pdfjs-dist/package.json')
    assert.ok(readFileSync(join(directory, 'pdf-viewer/worker.js'), 'utf8').includes(version))
})

test('a file that did not change is not written, and one that changed is', () => {
    copyPdfAssets(directory)
    assert.deepEqual(copyPdfAssets(directory), [])
    const changed = join(directory, 'pdf-viewer/text-layer.css')
    writeFileSync(changed, 'old')
    assert.deepEqual(copyPdfAssets(directory), [changed])
})

test('the viewer loads each file at its address', () => {
    const source = readFileSync(VIEWER, 'utf8')
    for (const name of Object.keys(PDF_ASSETS)) assert.ok(source.includes(`'/${name}'`), name)
})
