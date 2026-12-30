/** A file over the limit of its field: the page refuses it, and the server when only the server knows the limit. */
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { buildAndPublish, pickFile, savePublication, visitAnonymously } from './public-form-helpers'

/** A PDF of `megabytes`: with many, the browser still sends it when an early answer comes. */
const pdfOf = (megabytes: number) => {
    const buffer = Buffer.alloc(megabytes * 1024 * 1024, ' ')
    buffer.write('%PDF-1.4\n')
    return { name: 'big.pdf', mimeType: 'application/pdf', buffer }
}

function uploadsOf(visitor: Page): string[] {
    const uploads: string[] = []
    visitor.on('request', request => {
        if (request.url().includes('/files/')) uploads.push(request.url())
    })
    return uploads
}

async function send(visitor: Page, megabytes: number) {
    await visitor.getByLabel('Name', { exact: true }).fill('Large file')
    await pickFile(visitor, pdfOf(megabytes))
    await visitor.getByTestId('form-wizard-next').click()
}

const tooLarge = (visitor: Page) => visitor.getByText('big.pdf is larger than 1 MB').first()

test('the page refuses a file over the limit and sends nothing', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Too large', { cvMaxSizeMb: 1 })
    const visitor = await visitAnonymously(browser, url)
    const uploads = uploadsOf(visitor)
    await send(visitor, 2)

    await expect(tooLarge(visitor)).toBeVisible()
    expect(uploads).toEqual([])
})

test('the visitor reads the refusal of a limit that the page does not know', async ({
    page,
    browser,
}) => {
    const visitor = await visitAnonymously(browser, await buildAndPublish(page, 'Lowered'))
    await expect(visitor.getByTestId('form-wizard-next')).toBeVisible()
    // The page has the form already, so it keeps the limit of 10 MB
    await page.getByTestId('web-form-max-upload').fill('1')
    await savePublication(page)

    const uploads = uploadsOf(visitor)
    await send(visitor, 8)

    await expect(tooLarge(visitor)).toBeVisible()
    // The check of the page let the file through: the text is that of the server
    expect(uploads).toHaveLength(1)
})
