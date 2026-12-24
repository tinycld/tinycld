// The viewer of a file: each kind of file, the way through the files, the download, and an address that does not work.
// The page of this spec is `FileViewerPage.tsx`. See the README.
import { readFile } from 'node:fs/promises'
import type { Locator, Page, Route } from '@playwright/test'
import { expect, test } from '../../e2e/harness/test'
import { layoutSizeOf, login, PHONE } from '../../e2e/helpers'
import { drawPicture, type PictureFile } from '../../e2e/pictures'

const PAGE = '/a/file-viewer'
/** The bytes of a file, and not the request that signs its address. */
const FILE = /\/api\/files\/(?!sign\b)\w+(\?|$)/

const textFile = (name: string, mimeType: string, text: string): PictureFile => ({
    name,
    mimeType,
    buffer: Buffer.from(text),
})

/** A PDF with one line of text on each page. */
function pdfOf(name: string, lines: string[]): PictureFile {
    const pageAt = (index: number) => 4 + 2 * index
    const kids = lines.map((_, index) => `${pageAt(index)} 0 R`).join(' ')
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        `<< /Type /Pages /Kids [${kids}] /Count ${lines.length} >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        ...lines.flatMap((line, index) => {
            const stream = `BT /F1 36 Tf 72 600 Td (${line}) Tj ET`
            const parts = `/Resources << /Font << /F1 3 0 R >> >> /Contents ${pageAt(index) + 1} 0 R`
            return [
                `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ${parts} >>`,
                `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
            ]
        }),
    ]
    let text = '%PDF-1.4\n'
    const offsets = objects.map((object, index) => {
        const offset = text.length
        text += `${index + 1} 0 obj\n${object}\nendobj\n`
        return `${String(offset).padStart(10, '0')} 00000 n \n`
    })
    const size = objects.length + 1
    const table = `xref\n0 ${size}\n0000000000 65535 f \n${offsets.join('')}`
    const trailer = `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${text.length}\n%%EOF\n`
    return textFile(name, 'application/pdf', text + table + trailer)
}

const viewer = (page: Page) => page.getByTestId('file-preview-modal')
const button = (page: Page, name: string) => viewer(page).getByRole('button', { name, exact: true })

/** Uploads the files on the page of the fixture, and opens the first one. */
async function openFiles(page: Page, files: PictureFile[]): Promise<void> {
    await login(page, { startAt: PAGE, landed: page.getByText('Choose files') })
    const choose = page.getByRole('button', { name: 'Choose files' })
    const opened = page.waitForEvent('filechooser')
    await choose.click()
    await (await opened).setFiles(files)
    await page.getByRole('button', { name: `Open ${files[0].name}`, exact: true }).click()
    await expect(viewer(page)).toBeVisible()
}

const naturalWidth = (image: Locator) =>
    image.evaluate((element: HTMLImageElement) => element.naturalWidth)

const canvases = (page: Page) => viewer(page).locator('canvas')

test('shows an image, a PDF and a text, with the buttons and the arrow keys', async ({ page }) => {
    await page.goto('/')
    const picture = await drawPicture(page, { width: 300, height: 200 })
    await openFiles(page, [
        picture,
        pdfOf('report.pdf', ['First page']),
        textFile('notes.txt', 'text/plain', 'The first line\nThe second line'),
    ])
    const image = viewer(page).getByRole('img', { name: picture.name })
    await expect(image).toBeVisible()
    await expect.poll(() => naturalWidth(image)).toBe(300)
    await expect(button(page, 'Previous file')).toBeDisabled()

    await button(page, 'Next file').click()
    await expect(canvases(page).first()).toBeVisible()
    await expect(viewer(page).getByText('First page')).toBeVisible()

    await page.keyboard.press('ArrowRight')
    await expect(viewer(page).getByText('The first line')).toBeVisible()
    await expect(button(page, 'Next file')).toBeDisabled()
    await page.keyboard.press('ArrowLeft')
    await expect(canvases(page).first()).toBeVisible()
    await button(page, 'Previous file').click()
    await expect(image).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(viewer(page)).toBeHidden()
})

test('the actions of the page get the file, and can close the viewer', async ({ page }) => {
    await openFiles(page, [textFile('notes.txt', 'text/plain', 'A line')])
    await button(page, 'Star').click()
    await expect(page.getByTestId('starred')).toHaveText('notes.txt')
    await button(page, 'Move to folder').click()
    await expect(viewer(page)).toBeHidden()
})

test('the download gives the name and the bytes', async ({ page }) => {
    const file = textFile('notes.bin', 'application/octet-stream', 'some bytes')
    await openFiles(page, [file])
    // One in the toolbar, and one on the card of a file that has no viewer
    await expect(button(page, 'Download')).toHaveCount(2)
    for (const index of [0, 1]) {
        const started = page.waitForEvent('download')
        await button(page, 'Download').nth(index).click()
        const download = await started
        expect(download.suggestedFilename()).toBe(file.name)
        expect(await readFile(await download.path())).toEqual(file.buffer)
    }
})

test('a text of a user never runs, and a long one is cut', async ({ page }) => {
    const html = '<h1>Title</h1><script>document.title = "ran"</script>'
    await openFiles(page, [
        textFile('page.html', 'text/html', html),
        textFile('long.txt', 'text/plain', `Start ${'é'.repeat(60_000)}`),
    ])
    await expect(viewer(page).getByText(html)).toBeVisible()
    await expect(viewer(page).getByRole('heading', { name: 'Title' })).toHaveCount(0)
    await expect(viewer(page).getByText('Only the first part')).toBeHidden()

    await button(page, 'Next file').click()
    await expect(viewer(page).getByText('Only the first part of the file is shown.')).toBeVisible()
    await expect(viewer(page).getByText(/^Start é+$/)).toBeVisible()
})

/** Stops the requests for the bytes of a file that `fails` names, and counts all of them. */
async function watchFile(page: Page, fails: (request: number) => boolean) {
    const seen = { count: 0, addresses: new Set<string>() }
    await page.route(FILE, (route: Route) => {
        seen.count += 1
        seen.addresses.add(route.request().url())
        return fails(seen.count) ? route.abort() : route.continue()
    })
    return seen
}

test('an address that does not work gives a new one, one time', async ({ page }) => {
    await page.goto('/')
    const picture = await drawPicture(page, { width: 300, height: 200 })
    let isBroken = true
    const seen = await watchFile(page, request => isBroken || request === 1)
    const signed: string[] = []
    page.on('request', request => {
        if (request.url().endsWith('/api/files/sign')) signed.push(request.url())
    })
    await openFiles(page, [picture])
    await expect(viewer(page).getByRole('alert')).toHaveText('Could not show this file.')
    // The first address, and the new one
    expect(signed).toHaveLength(2)
    expect(seen.count).toBeLessThanOrEqual(2)

    isBroken = false
    await button(page, 'Try again').click()
    const image = viewer(page).getByRole('img', { name: picture.name })
    await expect.poll(() => naturalWidth(image)).toBe(300)
})

test('a long PDF draws the pages near the screen, and its text can be selected', async ({
    page,
}) => {
    const lines = Array.from({ length: 30 }, (_, index) => `Page number ${index + 1}`)
    await openFiles(page, [
        pdfOf('long.pdf', lines),
        textFile('notes.txt', 'text/plain', 'The next file'),
    ])
    const line = viewer(page).getByText('Page number 1', { exact: true })
    await expect(line).toBeVisible()
    expect(await canvases(page).count()).toBeLessThan(8)

    const box = await line.boundingBox()
    if (box === null) throw new Error('the line has no box')
    await page.mouse.move(box.x + 1, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 8 })
    await page.mouse.up()
    const selected = () => page.evaluate(() => document.getSelection()?.toString() ?? '')
    expect(await selected()).toContain('Page number')
    // The arrow is for the selection now
    await page.keyboard.press('ArrowRight')
    await expect(line).toBeVisible()

    const pages = viewer(page).getByTestId('pdf-pages')
    await pages.evaluate(element => element.scrollTo({ top: element.scrollHeight }))
    await expect(viewer(page).getByText('Page number 30', { exact: true })).toBeVisible()
    // The first page is free again
    await expect(line).toHaveCount(0)
    expect(await canvases(page).count()).toBeLessThan(8)
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true, isMobile: true })

    test('the toolbar fits beside a long name, with buttons for a finger', async ({ page }) => {
        const long = `${'a very long name of a file '.repeat(5)}.txt`
        await openFiles(page, [
            textFile(long, 'text/plain', 'The first line'),
            pdfOf('report.pdf', ['First page']),
        ])
        const names = ['Previous file', 'Next file', 'Star', 'Move to folder', 'Download']
        for (const name of [...names, 'Close preview']) {
            const { width, height } = await layoutSizeOf(button(page, name))
            expect(width, name).toBeGreaterThanOrEqual(44)
            expect(height, name).toBeGreaterThanOrEqual(44)
            await expect(button(page, name)).toBeInViewport({ ratio: 1 })
        }
        await expect(viewer(page).getByText(long)).toBeInViewport()
        await expect(viewer(page).getByText('The first line')).toBeVisible()
        await button(page, 'Next file').tap()
        await expect(canvases(page).first()).toBeVisible()
        await button(page, 'Close preview').tap()
        await expect(viewer(page)).toBeHidden()
    })
})
