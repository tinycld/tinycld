// The viewer of a file: each kind of file, the way through the files, the download, and an address that does not work.
// The page is the first one of the fixture package `filestub`. It uploads the files as the user.
import { readFile } from 'node:fs/promises'
import type { Locator, Page, Route } from '@playwright/test'
import { expect, test } from './harness/test'
import { layoutSizeOf, login, PHONE } from './helpers'
import { pdfOf } from './pdf-file'
import { drawPicture, type PictureFile } from './pictures'

/** The package has no entry in the rail, so the sign-in opens its page by the address. */
const PAGE = '/a/filestub'
/** The bytes of a file, and not the request that signs its address. */
const FILE = /\/api\/files\/(?!sign\b)\w+(\?|$)/

const textFile = (name: string, mimeType: string, text: string): PictureFile => ({
    name,
    mimeType,
    buffer: Buffer.from(text),
})

/** Two seconds of silence. */
function soundFile(name: string): PictureFile {
    const [rate, header] = [8_000, 44]
    // 128 is silence for 8 bits
    const buffer = Buffer.alloc(header + 2 * rate, 128)
    const size = buffer.length
    buffer.write('RIFF', 0)
    buffer.writeUInt32LE(size - 8, 4)
    buffer.write('WAVEfmt ', 8)
    buffer.writeUInt32LE(16, 16)
    // PCM, one channel, 8 bits
    buffer.writeUInt16LE(1, 20)
    buffer.writeUInt16LE(1, 22)
    buffer.writeUInt32LE(rate, 24)
    buffer.writeUInt32LE(rate, 28)
    buffer.writeUInt16LE(1, 32)
    buffer.writeUInt16LE(8, 34)
    buffer.write('data', 36)
    buffer.writeUInt32LE(size - header, 40)
    return { name, mimeType: 'audio/wav', buffer }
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

test('a type of a package shows the document that its route makes', async ({ page }) => {
    // The viewer and the address of the route come from the slot `core.previews` of `filestub`
    await openFiles(page, [
        textFile('order.cog', 'application/x-order', 'Two cogs\n<b>One widget</b>'),
        textFile('notes.txt', 'text/plain', 'The next file'),
    ])
    const lines = viewer(page).frameLocator('iframe[title="order.cog"]').locator('p')
    await expect(lines).toHaveText(['Two cogs', '<b>One widget</b>'])
    await button(page, 'Next file').click()
    await expect(viewer(page).getByText('The next file')).toBeVisible()
})

test('the image that a route puts in its document is in the frame and in the print', async ({
    page,
}) => {
    await page.addInitScript(() => {
        const prints: object[] = []
        Object.assign(window, { prints })
        const watch = (frame: HTMLIFrameElement) =>
            frame.addEventListener('load', () => {
                const view = frame.contentWindow
                view?.addEventListener('beforeprint', () => {
                    const images = [...view.document.images]
                    prints.push(
                        images.map(({ src, naturalWidth }) => [src.split(',')[0], naturalWidth])
                    )
                })
            })
        new MutationObserver(changes => {
            for (const node of changes.flatMap(({ addedNodes }) => [...addedNodes])) {
                if (node instanceof HTMLIFrameElement && node.sandbox.contains('allow-modals')) {
                    watch(node)
                }
            }
        }).observe(document, { childList: true, subtree: true })
    })
    const asked: string[] = []
    page.on('request', request => {
        if (FILE.test(request.url())) asked.push(request.url())
    })
    await page.goto('/')
    const { buffer } = await drawPicture(page, { width: 300, height: 200 })
    await openFiles(page, [{ name: 'order.cog', mimeType: 'application/x-order', buffer }])
    const image = viewer(page).frameLocator('iframe[title="order.cog"]').getByAltText('The order')
    await expect.poll(() => naturalWidth(image)).toBe(300)
    await expect(image).toHaveAttribute('src', /^data:image\/png;base64,/)

    await button(page, 'Print the order').click()
    await expect(viewer(page).getByTestId('print-status')).toHaveText('success')
    const prints = await page.evaluate(() => Reflect.get(window, 'prints'))
    expect(prints).toEqual([[['data:image/png;base64', 300]]])
    // The image came in the document, with no request of its own
    expect(asked).toEqual([])
})

test('the actions of the page get the file, and can close the viewer', async ({ page }) => {
    await openFiles(page, [textFile('notes.txt', 'text/plain', 'A line')])
    await button(page, 'Star').click()
    await expect(page.getByTestId('starred')).toHaveText('notes.txt')
    await button(page, 'Move to folder').click()
    await expect(viewer(page)).toBeHidden()
})

test('the dialog of an action of a package is above the viewer, and closes alone', async ({
    page,
}) => {
    await openFiles(page, [textFile('ask-notes.txt', 'text/plain', 'A line')])
    const opener = button(page, 'Ask about the file')
    const dialog = page.getByRole('dialog', { name: 'Ask about the file' })
    await opener.click()
    await expect(dialog.getByText('The file ask-notes.txt')).toBeInViewport()
    // A press reaches it, so nothing covers it
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()

    await opener.click()
    await expect
        .poll(() => dialog.evaluate(node => node.contains(document.activeElement)))
        .toBe(true)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(viewer(page).getByText('A line')).toBeVisible()
    await expect(opener).toBeFocused()
    await page.keyboard.press('Escape')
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

test('the card of a file with a long name scrolls on a phone on its side', async ({ page }) => {
    await page.setViewportSize({ width: PHONE.height, height: PHONE.width })
    const name = `${'WWWW '.repeat(32)}.bin`
    await openFiles(page, [textFile(name, 'application/octet-stream', 'some bytes')])
    const title = viewer(page).getByText(name).last()
    const download = button(page, 'Download').last()
    await expect(title).toBeInViewport()
    // The icon does not give its place to the text
    const icon = title.locator('xpath=preceding-sibling::*[1]')
    expect((await layoutSizeOf(icon)).height).toBe(80)
    await title.hover()
    // With the wheel: a script can also scroll what a user cannot
    await page.mouse.wheel(0, 1000)
    await expect(download).toBeInViewport({ ratio: 1 })
    await page.mouse.wheel(0, -1000)
    await expect(title).toBeInViewport({ ratio: 1 })

    // With room for all, the card is in the center
    await page.setViewportSize({ width: 1400, height: 1000 })
    const centerOf = async (part: Locator) => {
        const { y, height } = (await part.boundingBox()) ?? { y: Number.NaN, height: 0 }
        return y + height / 2
    }
    await expect.poll(() => centerOf(title)).toBeGreaterThan(400)
    await expect(download).toBeInViewport({ ratio: 1 })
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

/** The requests for a signed address. */
function watchSigned(page: Page): string[] {
    const signed: string[] = []
    page.on('request', request => {
        if (request.url().endsWith('/api/files/sign')) signed.push(request.url())
    })
    return signed
}

test('an address that does not work gives a new one, one time', async ({ page }) => {
    await page.goto('/')
    const picture = await drawPicture(page, { width: 300, height: 200 })
    let isBroken = true
    const seen = await watchFile(page, request => isBroken || request === 1)
    const signed = watchSigned(page)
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

test('a PDF with a password asks for it in the viewer, and can show no pages', async ({ page }) => {
    const signed = watchSigned(page)
    await openFiles(page, [
        pdfOf('locked.pdf', ['The secret page'], { password: 'cog 7' }),
        pdfOf('open.pdf', ['The second file']),
    ])
    const password = viewer(page).getByLabel('Password of the PDF')
    await expect(password).toBeFocused()
    await button(page, 'Open the PDF').click()
    await expect(viewer(page).getByText('Enter the password')).toBeVisible()
    await password.fill('wrong')
    await password.press('Enter')
    const alert = viewer(page).getByRole('alert')
    await expect(alert).toHaveText('The password is not correct. Try again.')
    await expect(password).toHaveValue('')

    await button(page, 'Cancel').click()
    await expect(alert).toHaveText('This PDF needs a password.')
    await expect(button(page, 'Download')).toHaveCount(2)
    expect(signed).toHaveLength(1)

    await expect(button(page, 'Try again')).toBeFocused()
    await page.keyboard.press('Enter')
    await password.fill('cog 7')
    await password.press('Enter')
    await expect(viewer(page).getByText('The secret page')).toBeVisible()
    expect(signed).toHaveLength(1)

    await button(page, 'Next file').click()
    await expect(viewer(page).getByText('The second file')).toBeVisible()
    await expect(viewer(page).getByText('The secret page')).toHaveCount(0)
})

test('a link of a PDF goes to a page that is not drawn, and one to the outside gets a new tab', async ({
    page,
    context,
}) => {
    const outside = 'https://outside.test/page'
    await context.route(outside, route => route.fulfill({ body: 'outside' }))
    const lines = Array.from({ length: 30 }, (_, index) => `Page number ${index + 1}`)
    await openFiles(page, [pdfOf('links.pdf', lines, { outsideLink: outside })])
    const links = viewer(page).locator('.annotationLayer a')
    await expect(links).toHaveCount(2)
    const last = viewer(page).getByText('Page number 30', { exact: true })
    await expect(last).toHaveCount(0)

    const opened = context.waitForEvent('page')
    await links.nth(1).click()
    const tab = await opened
    // the address is the subject: the new tab goes to the address of the link in the PDF
    await expect(tab).toHaveURL(outside)
    expect(await tab.evaluate(() => window.opener)).toBeNull()
    await tab.close()

    await links.first().click()
    await expect(last).toBeInViewport()
    await expect(viewer(page)).toBeVisible()
})

test('a sound goes on at its place with a new address, and the next one starts at 0', async ({
    page,
}) => {
    await openFiles(page, [soundFile('one.wav'), soundFile('two.wav')])
    const sound = viewer(page).locator('audio')
    const read = <Value>(value: (element: HTMLAudioElement) => Value) => sound.evaluate(value)
    await expect.poll(() => read(element => element.readyState)).toBeGreaterThan(0)
    const first = await read(element => element.src)
    // As after the end of the address, which comes too late for a test
    await read(element => {
        element.currentTime = 1
        element.volume = 0.25
        element.playbackRate = 1.5
        element.dispatchEvent(new Event('error'))
    })
    await expect.poll(() => read(element => element.src)).not.toBe(first)
    await expect.poll(() => read(element => element.currentTime)).toBe(1)
    const { paused, volume, playbackRate } = await read(element => ({
        paused: element.paused,
        volume: element.volume,
        playbackRate: element.playbackRate,
    }))
    expect({ paused, volume, playbackRate }).toEqual({
        paused: true,
        volume: 0.25,
        playbackRate: 1.5,
    })

    await button(page, 'Next file').click()
    await expect(sound).toHaveAccessibleName('two.wav')
    await expect.poll(() => read(element => element.readyState)).toBeGreaterThan(0)
    expect(await read(element => element.currentTime)).toBe(0)
})

test('with no network, a file shows the failure, and then the file when the network is back', async ({
    page,
    context,
}) => {
    await openFiles(page, [
        textFile('one.txt', 'text/plain', 'The first file'),
        textFile('two.txt', 'text/plain', 'The second file'),
    ])
    await expect(viewer(page).getByText('The first file')).toBeVisible()
    await context.setOffline(true)
    await button(page, 'Next file').click()
    await expect(viewer(page).getByRole('alert')).toHaveText('Could not show this file.')
    await expect(button(page, 'Try again')).toBeVisible()
    await context.setOffline(false)
    await expect(viewer(page).getByText('The second file')).toBeVisible()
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

        // Now there are four actions, and the places are for two
        await button(page, 'Star').tap()
        const more = button(page, 'More actions')
        await expect(more).toBeInViewport({ ratio: 1 })
        await expect(button(page, 'Star')).toBeInViewport({ ratio: 1 })
        await expect(button(page, 'Move to folder')).toHaveCount(0)
        for (const name of ['Previous file', 'Next file', 'Download', 'Close preview']) {
            await expect(button(page, name)).toBeInViewport({ ratio: 1 })
        }
        await more.tap()
        await expect(page.getByRole('menuitem')).toHaveText([
            'Move to folder',
            'Remove star',
            'Make a copy',
        ])
        // The arrow is for the menu now
        await page.keyboard.press('ArrowRight')
        await expect(viewer(page).getByText('The first line')).toBeVisible()
        await page.getByRole('menuitem', { name: 'Remove star' }).tap()
        await expect(page.getByRole('menuitem')).toHaveCount(0)
        await expect(button(page, 'Move to folder')).toBeVisible()
        // The menu that had the focus is gone
        await expect(button(page, 'Star')).toBeFocused()

        await button(page, 'Next file').tap()
        await expect(canvases(page).first()).toBeVisible()
        await button(page, 'Close preview').tap()
        await expect(viewer(page)).toBeHidden()

        // An action in the menu can close the viewer too
        await page.getByRole('button', { name: 'Open report.pdf' }).tap()
        await button(page, 'Star').tap()
        await more.tap()
        await page.getByRole('menuitem', { name: 'Move to folder' }).tap()
        await expect(page.getByRole('menuitem')).toHaveCount(0)
        await expect(viewer(page)).toBeHidden()
    })

    test('the actions that do not fit are in a sheet above the viewer, which closes alone', async ({
        page,
    }) => {
        await openFiles(page, [
            textFile('one.txt', 'text/plain', 'The first file'),
            textFile('two.txt', 'text/plain', 'The second file'),
        ])
        await button(page, 'Star').tap()
        const more = button(page, 'More actions')
        const row = page.getByRole('menuitem', { name: 'Make a copy' })
        const sheet = page.getByRole('dialog', { name: 'More actions' })
        const hasFocus = () => sheet.evaluate(node => node.contains(document.activeElement))
        const openSheet = async () => {
            await more.tap()
            await expect(sheet).toBeInViewport({ ratio: 1 })
            await expect.poll(hasFocus).toBe(true)
        }
        const expectOnlyViewer = async () => {
            await expect(sheet).toHaveCount(0)
            await expect(viewer(page).getByText('The first file')).toBeVisible()
            await expect(more).toBeFocused()
        }

        await openSheet()
        await row.tap()
        await expectOnlyViewer()
        await expect(page.getByTestId('copies')).toHaveText('1')

        await openSheet()
        // The next file is there, but the arrow is not for the viewer now
        await page.keyboard.press('ArrowRight')
        await expect(sheet).toBeVisible()
        await page.keyboard.press('Escape')
        await expectOnlyViewer()

        await openSheet()
        // The sheet hangs from the top, so this is outside of it
        await page.touchscreen.tap(PHONE.width / 2, PHONE.height - 40)
        await expectOnlyViewer()
        await expect(page.getByTestId('copies')).toHaveText('1')

        // The arrow is for the viewer again
        await page.keyboard.press('ArrowRight')
        await expect(viewer(page).getByText('The second file')).toBeVisible()
    })

    test('the focus stays in the viewer when a wider screen takes the actions out of the sheet', async ({
        page,
    }) => {
        await openFiles(page, [textFile('one.txt', 'text/plain', 'The first file')])
        await button(page, 'Star').tap()
        const sheet = page.getByRole('dialog', { name: 'More actions' })
        const row = (name: string) => page.getByRole('menuitem', { name })
        await button(page, 'More actions').tap()
        await row('Move to folder').focus()
        await page.setViewportSize({ width: 844, height: PHONE.width })
        await expect(row('Move to folder')).toHaveCount(0)
        await expect(row('Remove star')).toBeVisible()
        expect(await sheet.evaluate(node => node.contains(document.activeElement))).toBe(true)

        // A press on the handle gives the focus to the sheet itself
        await sheet.getByTestId('sheet-handle').click()
        await expect(sheet).toBeFocused()
        await page.setViewportSize({ width: 1400, height: PHONE.height })
        await expect(sheet).toHaveCount(0)
        await expect(button(page, 'Star')).toBeFocused()
    })
})
