/** The Submissions tab of a web form: what an admin reads, gets and deletes, and who does not see it. */
import { readFile } from 'node:fs/promises'
import type { Browser, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { loginAs, PHONE } from './helpers'
import {
    buildAndPublish,
    CONFIRMATION,
    fillAndSend,
    RESUME,
    visitAnonymously,
} from './public-form-helpers'

const unique = (name: string) => `${name} ${Date.now()}`

/** A visitor sends the form at `url`, with the name and the file. */
async function send(browser: Browser, url: string, name: string) {
    const visitor = await visitAnonymously(browser, url)
    await fillAndSend(visitor, name)
    await expect(visitor.getByText(CONFIRMATION)).toBeVisible()
    await visitor.context().close()
}

const rows = (page: Page) => page.getByTestId('submission-row')
const rowOf = (page: Page, name: string) => rows(page).filter({ hasText: name })
const detail = (page: Page) => page.getByTestId('web-form-submission-detail')

const downloadButton = (page: Page) =>
    detail(page).getByRole('button', { name: `Download ${RESUME.name}` })

const openTab = (page: Page) => page.getByTestId('form-tab-submissions').click()

test('an admin reads the answers and downloads the file', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Read')
    const name = unique('Reader')
    await send(browser, url, name)
    await openTab(page)

    await rowOf(page, name).click()
    await expect(detail(page).getByText(name, { exact: true })).toBeVisible()
    await expect(detail(page).getByText(RESUME.name, { exact: true })).toBeVisible()

    const address = page.url()
    const started = page.waitForEvent('download')
    await downloadButton(page).click()
    const download = await started
    expect(download.suggestedFilename()).toBe(RESUME.name)
    expect(await readFile(await download.path())).toEqual(RESUME.buffer)
    // The file of a visitor never takes the place of the app
    expect(page.url()).toBe(address)
})

test('a new submission shows with no reload', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Live')
    await openTab(page)
    await expect(page.getByText('No submissions yet.')).toBeVisible()

    const first = unique('First')
    await send(browser, url, first)
    await expect(rows(page)).toHaveText([new RegExp(first)])

    const second = unique('Second')
    await send(browser, url, second)
    await expect(rows(page)).toHaveText([new RegExp(second), new RegExp(first)])
})

test('an admin deletes a submission, and its file is gone', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Delete')
    const kept = unique('Kept')
    const gone = unique('Gone')
    await send(browser, url, kept)
    await send(browser, url, gone)
    await openTab(page)

    await rowOf(page, gone).click()
    // The address of the file, as the download asks for it
    const signed = page.waitForResponse(response => response.url().endsWith('/api/files/sign'))
    const started = page.waitForEvent('download')
    await downloadButton(page).click()
    const fileUrl = Object.values((await (await signed).json()).urls)[0] as string
    await started
    await detail(page).getByTestId('web-form-delete-submission').click()
    // The delete asks first
    await expect(rows(page)).toHaveCount(2)
    await page.getByTestId('web-form-delete-confirm').click()

    await expect(detail(page)).toBeHidden()
    await expect(rows(page)).toHaveText([new RegExp(kept)])
    expect((await page.request.get(fileUrl)).status()).toBe(404)
})

test('the publish and submissions tabs work at 390×844', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Phone')
    const name = unique('Phone')
    await send(browser, url, name)
    await page.setViewportSize(PHONE)
    await page.getByTestId('form-tab-publish').click()
    await expect(page.getByTestId('web-form-embed-code')).toBeVisible()

    await openTab(page)
    await expect(rowOf(page, name)).toBeInViewport()
    // Cards, so there is no head of a table, and nothing to scroll to the side
    await expect(page.getByText('Received', { exact: true })).toHaveCount(0)
    const sizes = await page
        .getByTestId('web-form-submissions')
        .evaluate(el => [el.scrollWidth, el.clientWidth])
    expect(sizes[0]).toBeLessThanOrEqual(sizes[1])

    await rowOf(page, name).click()
    await expect(detail(page).getByText(name, { exact: true })).toBeVisible()
    await expect(detail(page).getByTestId('web-form-delete-submission')).toBeInViewport()
})

test('a member cannot open the submissions of a form', async ({ page, browser, newMember }) => {
    const url = await buildAndPublish(page, 'Private')
    await send(browser, url, unique('Private'))
    await openTab(page)
    await expect(rows(page)).toHaveCount(1)
    const address = page.url()

    const member = await newMember('member')
    const context = await browser.newContext()
    const other = await context.newPage()
    await loginAs(other, member.email, member.password, { startAt: address })

    await expect(rows(other)).toHaveCount(0)
    await expect(other.getByTestId('form-tab-submissions')).toHaveCount(0)
    await context.close()
})
