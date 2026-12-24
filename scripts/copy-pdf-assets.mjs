// Copies the parts of the PDF viewer that the browser loads by their address: the worker and two style sheets.
//   node scripts/copy-pdf-assets.mjs
// writes them to public/pdf-viewer/, because the page policy of the server permits no script and no style of another site,
// and the build gives no address for a file of a library. Git ignores the directory. `pnpm install`, `check` and `e2e` run
// this, so the files are always those of the installed version: the worker refuses a viewer of another one.
import './node-version.mjs'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP = resolve(import.meta.dirname, '..')
const PUBLIC = resolve(APP, 'public')

const ofApp = createRequire(resolve(APP, 'package.json'))
// The `pdfjs-dist` that `react-pdf` uses, also when the app has a second one
const ofViewer = createRequire(ofApp.resolve('react-pdf'))

/** The name in public/, and the file of the library. The worker has the end `.js`: each server knows its type. */
export const PDF_ASSETS = {
    'pdf-viewer/worker.js': ofViewer.resolve('pdfjs-dist/build/pdf.worker.min.mjs'),
    'pdf-viewer/text-layer.css': ofApp.resolve('react-pdf/dist/Page/TextLayer.css'),
    'pdf-viewer/annotation-layer.css': ofApp.resolve('react-pdf/dist/Page/AnnotationLayer.css'),
}

/** Gives the files that it wrote. A write with no change would make a running `ferrobase dev` build again. */
export function copyPdfAssets(directory = PUBLIC) {
    const written = []
    for (const [name, source] of Object.entries(PDF_ASSETS)) {
        const target = resolve(directory, name)
        const content = readFileSync(source)
        if (existsSync(target) && readFileSync(target).equals(content)) continue
        mkdirSync(resolve(target, '..'), { recursive: true })
        writeFileSync(target, content)
        written.push(target)
    }
    return written
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    for (const file of copyPdfAssets()) console.log(relative(APP, file))
}
