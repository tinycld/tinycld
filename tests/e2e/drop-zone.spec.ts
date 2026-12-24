// The drop of files from outside the browser: which zone gets it, when the overlay shows, and what a folder gives. The
// page is `routes/drop-zone.tsx` of the fixture package `filestub`.
import { mkdir, writeFile } from 'node:fs/promises'
import type { Page, TestInfo } from '@playwright/test'
import { dragFiles } from './file-drag'
import { expect, test } from './harness/test'
import { login } from './helpers'

/** The package has no entry in the rail, so the sign-in opens its page by the address. */
const PAGE = '/filestub/drop-zone'

const openPage = (page: Page) =>
    login(page, { startAt: PAGE, landed: page.getByText('Choose files') })

const overlay = (page: Page, zone: 'outer' | 'inner') => page.getByText(`Drop on the ${zone} zone`)
const uploads = (page: Page, zone: 'outer' | 'inner') => page.getByTestId(`${zone}-uploads`)

async function fileOnDisk(testInfo: TestInfo, name: string): Promise<string> {
    const path = testInfo.outputPath(name)
    await writeFile(path, `The text of ${name}`)
    return path
}

test('a drop uploads the files, and the same file again', async ({ page }, testInfo) => {
    const paths = [await fileOnDisk(testInfo, 'one.txt'), await fileOnDisk(testInfo, 'two.txt')]
    await openPage(page)
    const drag = await dragFiles(page, paths)
    await drag.moveTo(page.getByTestId('outer'))
    await expect(overlay(page, 'outer')).toBeVisible()
    await drag.drop()
    await expect(overlay(page, 'outer')).toBeHidden()
    await expect(uploads(page, 'outer')).toHaveText('one.txt: donetwo.txt: done')

    const again = await dragFiles(page, paths.slice(0, 1))
    await again.moveTo(page.getByTestId('outer'))
    await again.drop()
    await expect(uploads(page, 'outer').getByText('one.txt: done')).toHaveCount(2)
    await expect(uploads(page, 'inner')).toHaveText('')
})

test('the overlay follows the pointer, and goes away when the drag ends', async ({
    page,
}, testInfo) => {
    await openPage(page)
    const drag = await dragFiles(page, [await fileOnDisk(testInfo, 'one.txt')])
    await drag.moveTo(page.getByTestId('outer'))
    await expect(overlay(page, 'outer')).toBeVisible()
    await drag.moveTo(page.getByRole('button', { name: 'Choose files' }))
    await expect(overlay(page, 'outer')).toBeVisible()
    await drag.moveTo(page.getByTestId('inner'))
    await expect(overlay(page, 'inner')).toBeVisible()
    await expect(overlay(page, 'outer')).toBeHidden()
    await drag.moveTo(page.getByRole('button', { name: 'Disable' }))
    await expect(overlay(page, 'inner')).toBeHidden()

    await drag.moveTo(page.getByTestId('inner'))
    await expect(overlay(page, 'inner')).toBeVisible()
    await drag.leavePage()
    await expect(overlay(page, 'inner')).toBeHidden()
    await expect(overlay(page, 'outer')).toBeHidden()

    await drag.moveTo(page.getByTestId('inner'))
    await expect(overlay(page, 'inner')).toBeVisible()
    await drag.endWithNoEvent()
    await page.getByRole('button', { name: 'Disable' }).hover()
    await expect(overlay(page, 'inner')).toBeHidden()
})

test('the inner zone, and the fields that take files, keep their drop', async ({
    page,
}, testInfo) => {
    await openPage(page)
    const path = await fileOnDisk(testInfo, 'one.txt')
    const toZone = await dragFiles(page, [path])
    await toZone.moveTo(page.getByTestId('inner'))
    await toZone.drop()
    await expect(uploads(page, 'inner')).toHaveText('one.txt: done')

    const field = page.getByRole('textbox', { name: 'Own drop' })
    const toField = await dragFiles(page, [path])
    await toField.moveTo(page.getByTestId('outer'))
    await expect(overlay(page, 'outer')).toBeVisible()
    await toField.moveTo(field)
    await toField.hold()
    await expect(overlay(page, 'outer')).toBeHidden()
    await toField.drop()
    await expect(field).toHaveValue('one.txt')

    const input = page.getByLabel('Own files')
    const toInput = await dragFiles(page, [path])
    await toInput.moveTo(page.getByTestId('outer'))
    await expect(overlay(page, 'outer')).toBeVisible()
    await toInput.moveTo(input)
    await expect(overlay(page, 'outer')).toBeHidden()
    await toInput.drop()
    await expect(input).toHaveValue(/one\.txt$/)
    await expect(uploads(page, 'outer')).toHaveText('')
})

test('the editor gives the zone each file that it does not take', async ({ page }, testInfo) => {
    await openPage(page)
    const plain = page.getByRole('textbox', { name: 'Plain editor' })
    const withImages = page.getByRole('textbox', { name: 'Image editor' })
    const image = await fileOnDisk(testInfo, 'one.png')

    const drag = await dragFiles(page, [image])
    await drag.moveTo(plain)
    await expect(overlay(page, 'outer')).toBeVisible()
    await drag.drop()
    await expect(uploads(page, 'outer')).toHaveText('one.png: done')

    const other = await dragFiles(page, [await fileOnDisk(testInfo, 'two.pdf')])
    await other.moveTo(withImages)
    await expect(overlay(page, 'outer')).toBeVisible()
    await other.drop()
    await expect(uploads(page, 'outer')).toHaveText('one.png: donetwo.pdf: done')
    await expect(page.getByTestId('editor-images')).toHaveText('')

    const taken = await dragFiles(page, [image])
    await taken.moveTo(page.getByTestId('outer-uploads'))
    await expect(overlay(page, 'outer')).toBeVisible()
    await taken.moveTo(withImages)
    await expect(overlay(page, 'outer')).toBeHidden()
    await taken.drop()
    await expect(page.getByTestId('editor-images')).toHaveText('one.png')
    await expect(uploads(page, 'outer')).toHaveText('one.png: donetwo.pdf: done')
})

// A PDF: the browser opens it in the place of the page, or in a new tab
const REFUSING = [
    { place: 'on a disabled zone', targetOf: (page: Page) => page.getByTestId('outer') },
    {
        place: 'beside each zone',
        targetOf: (page: Page) => page.getByRole('button', { name: 'Enable' }),
    },
    {
        place: 'on a part that stops the events',
        targetOf: (page: Page) => page.getByRole('button', { name: 'Choose files' }),
    },
]
for (const { place, targetOf } of REFUSING) {
    test(`a drop ${place} gives no files, and the browser does not open the file`, async ({
        page,
    }, testInfo) => {
        await openPage(page)
        await page.getByRole('button', { name: 'Disable' }).click()
        await expect(page.getByRole('button', { name: 'Enable' })).toBeVisible()
        await page.getByRole('button', { name: 'Choose files' }).evaluate(part => {
            for (const type of ['dragenter', 'dragover', 'drop']) {
                part.addEventListener(type, event => event.stopPropagation())
            }
        })
        const target = targetOf(page)
        const opened: string[] = []
        page.context().on('page', () => opened.push('a new tab'))
        page.on('framenavigated', frame => opened.push(frame.url()))

        const drag = await dragFiles(page, [await fileOnDisk(testInfo, 'one.pdf')])
        await drag.moveTo(target)
        await drag.hold()
        await drag.drop()

        // A drop that works comes after it, so the first one had its time
        const next = await dragFiles(page, [await fileOnDisk(testInfo, 'one.txt')])
        await next.moveTo(page.getByTestId('inner'))
        await next.drop()
        await expect(uploads(page, 'inner')).toHaveText('one.txt: done')
        await expect(uploads(page, 'outer')).toHaveText('')
        await expect(overlay(page, 'outer')).toBeHidden()
        expect(opened).toEqual([])
    })
}

test('a folder gives a message and no file, and the files beside it come', async ({
    page,
}, testInfo) => {
    const folder = testInfo.outputPath('photos')
    await mkdir(folder)
    await openPage(page)
    const drag = await dragFiles(page, [folder, await fileOnDisk(testInfo, 'one.txt')])
    await drag.moveTo(page.getByTestId('outer'))
    await drag.drop()
    await expect(page.getByText('Folders cannot be added')).toBeVisible()
    await expect(uploads(page, 'outer')).toHaveText('one.txt: done')
})

test('the button does the same as a drop', async ({ page }) => {
    await openPage(page)
    const opened = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Choose files' }).click()
    const file = { name: 'one.txt', mimeType: 'text/plain', buffer: Buffer.from('one') }
    await (await opened).setFiles([file])
    await expect(uploads(page, 'outer')).toHaveText('one.txt: done')
})
