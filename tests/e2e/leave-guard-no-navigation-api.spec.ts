// A browser with no Navigation API cannot take back a step of its history. There the Back and Close of the app must ask
// before the history moves, or the address leaves the editor that stays on the screen, and a second press leaves the app.
import type { Page } from '@playwright/test'
import { login } from './helpers'
import { expect, test } from './report-fixtures'
import { addColumn, openReportsHub, SALES_SOURCE, startReport } from './reports-helpers'
import { addField, canvas, createForm, openFormsSettings, pageKeys } from './web-forms-helpers'

async function removeNavigationApi(page: Page) {
    await page.addInitScript(() => {
        delete (window as { navigation?: unknown }).navigation
    })
}

const question = (page: Page) => page.getByText('Discard changes?', { exact: true })
const discard = (page: Page) => page.getByText('Discard', { exact: true })

// the address is the subject: the history must not move before the person discards, and then moves one step
test('Close of a new report asks each time, and "Keep editing" keeps its address', async ({
    freshMember,
}) => {
    const p = freshMember.page
    await removeNavigationApi(p)
    // The member is signed in on a document that has the API: a new document is without it
    await p.reload()
    await openReportsHub(p)
    expect(await p.evaluate(() => 'navigation' in window)).toBe(false)
    const hubUrl = p.url()
    await startReport(p, SALES_SOURCE)
    await addColumn(p, ['amount'])
    const builderUrl = p.url()

    for (let turn = 0; turn < 2; turn++) {
        await p.getByTestId('report-builder-close').click()
        await expect(question(p)).toBeVisible()
        await expect(p).toHaveURL(builderUrl)
        await p.getByText('Keep editing', { exact: true }).click()
        await expect(question(p)).toBeHidden()
        await expect(p.getByTestId('report-builder')).toBeVisible()
        await expect(p).toHaveURL(builderUrl)
    }

    await p.getByTestId('report-builder-close').click()
    await discard(p).click()
    await expect(p.getByTestId('reports-hub')).toBeVisible()
    await expect(p).toHaveURL(hubUrl)
    await expect(question(p)).toHaveCount(0)
})

// the address is the subject: the history must not move before the person discards, and then moves one step
test('the Back of a dirty form asks each time, and "Cancel" keeps its address', async ({
    page,
}) => {
    await removeNavigationApi(page)
    await login(page)
    await openFormsSettings(page)
    const listUrl = page.url()
    await createForm(page, `No navigation ${Date.now()}`)
    const editorUrl = page.url()
    const [firstPage] = await pageKeys(page)
    await addField(page, firstPage, 'text', 'Draft note')
    const draft = canvas(page).getByText('Draft note', { exact: true })
    await expect(draft).toBeVisible()

    for (let turn = 0; turn < 2; turn++) {
        await page.getByTestId('form-back').click()
        await expect(question(page)).toBeVisible()
        await expect(page).toHaveURL(editorUrl)
        await page.getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(question(page)).toBeHidden()
        await expect(draft).toBeVisible()
        await expect(page).toHaveURL(editorUrl)
    }

    await page.getByTestId('form-back').click()
    await discard(page).click()
    await expect(page.getByTestId('forms-new')).toBeVisible()
    await expect(page).toHaveURL(listUrl)
    await expect(question(page)).toHaveCount(0)
})

// With the API the guard can also hold a step of the browser: it must not ask for the same press a second time
// the address is the subject: one "Discard" moves the history one step, to the hub
test('with the Navigation API, one "Discard" leaves a new report', async ({ freshMember }) => {
    const p = freshMember.page
    await openReportsHub(p)
    const hubUrl = p.url()
    await startReport(p, SALES_SOURCE)
    await addColumn(p, ['amount'])

    await p.getByTestId('report-builder-close').click()
    await discard(p).click()
    await expect(p.getByTestId('reports-hub')).toBeVisible()
    await expect(p).toHaveURL(hubUrl)
    await expect(question(p)).toHaveCount(0)
})
