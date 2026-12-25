/**
 * The focus of a public form when its content changes on the same page: without a move, a person with a keyboard or a
 * screen reader loses their place, and nothing says that the form was sent.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login } from './helpers'
import {
    answerOfSubmit,
    publishDraft,
    savePublication,
    tabTo,
    visitAnonymously,
    visitorErrors,
} from './public-form-helpers'
import { addField, createForm, openFormsSettings, pageKeys, saveForm } from './web-forms-helpers'

const FIRST = 'About you'
const SECOND = 'Your note'

/** A form of two pages, saved, with the editor open. */
async function buildTwoPages(page: Page, name: string): Promise<void> {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `${name} ${Date.now()}`)
    const [first] = await pageKeys(page)
    await addField(page, first, 'text', 'Name')
    await page.getByTestId(`form-field-name`).getByText('Name', { exact: true }).click()
    await page.locator('[data-testid$=".required"]').click()
    await page.getByTestId('form-add-page').click()
    await expect.poll(async () => (await pageKeys(page)).length).toBe(2)
    const [, second] = await pageKeys(page)
    await addField(page, second, 'text', 'Comment')
    for (const [key, title] of [
        [first, FIRST],
        [second, SECOND],
    ]) {
        const input = page.getByTestId(`form-page-title-${key}`)
        await input.fill(title)
        await input.press('Enter')
    }
    await saveForm(page)
}

const activeTag = (page: Page) => page.evaluate(() => document.activeElement?.tagName)

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 2, name })

test('the focus goes to the new page after Next and Back, and to the news of a Send', async ({
    page,
    browser,
}) => {
    await buildTwoPages(page, 'Focus')
    const visitor = await visitAnonymously(browser, await publishDraft(page))
    const name = visitor.getByLabel('Name', { exact: true })
    const next = visitor.getByTestId('form-wizard-next')
    await expect(heading(visitor, FIRST)).toBeVisible()
    expect(await activeTag(visitor)).toBe('BODY')

    // A Next with an error stays on its page, and the field keeps the focus
    await tabTo(visitor, next)
    await visitor.keyboard.press('Enter')
    await expect(name).toBeFocused()

    await visitor.keyboard.type('Ada')
    await visitor.keyboard.press('Enter')
    await expect(heading(visitor, SECOND)).toBeFocused()
    // The next Tab goes on from the heading
    await visitor.keyboard.press('Tab')
    await expect(visitor.getByLabel('Comment', { exact: true })).toBeFocused()

    // After the error of before, Back still goes to the heading and not to that field
    await tabTo(visitor, visitor.getByTestId('form-wizard-back'))
    await visitor.keyboard.press('Enter')
    await expect(heading(visitor, FIRST)).toBeFocused()

    await tabTo(visitor, next)
    await visitor.keyboard.press('Enter')
    await expect(heading(visitor, SECOND)).toBeFocused()

    await tabTo(visitor, next)
    const answer = answerOfSubmit(visitor)
    await visitor.keyboard.press('Enter')
    await answer
    await expect(heading(visitor, 'Your answers were sent')).toBeFocused()
    expect(visitorErrors(visitor)).toEqual([])
})

test('a Send to a form that was turned off moves the focus to that news', async ({
    page,
    browser,
}) => {
    await buildTwoPages(page, 'Off')
    const visitor = await visitAnonymously(browser, await publishDraft(page))
    const name = visitor.getByLabel('Name', { exact: true })
    await name.fill('Ada')
    await name.press('Enter')
    await expect(heading(visitor, SECOND)).toBeFocused()
    await page.getByTestId('web-form-enabled').click()
    await savePublication(page)

    await tabTo(visitor, visitor.getByTestId('form-wizard-next'))
    await visitor.keyboard.press('Enter')
    await expect(heading(visitor, 'This form is not available.')).toBeFocused()
})

test('a form in a frame of another site does not take the focus at its load', async ({
    page,
    browser,
}) => {
    await buildTwoPages(page, 'Framed')
    const url = await publishDraft(page)

    const context = await browser.newContext()
    const site = await context.newPage()
    await site.route('http://other.example/', route =>
        route.fulfill({
            contentType: 'text/html',
            body: `<button>Of the site</button><iframe title="Form" src="${url}" width="600" height="500"></iframe>`,
        })
    )
    // The server lets no other site show a form yet (the Publish tab says it), so the test takes that rule away
    await site.route(url, async route => {
        const response = await route.fetch()
        const headers = response.headers()
        delete headers['content-security-policy']
        delete headers['x-frame-options']
        await route.fulfill({ response, headers })
    })
    // The one legitimate goto: the first load of a new context
    await site.goto('http://other.example/')
    const form = site.frameLocator('iframe[title="Form"]')
    await expect(form.getByRole('heading', { level: 2, name: FIRST })).toBeVisible()
    await expect(form.getByLabel('Name', { exact: true })).toBeVisible()
    expect(await activeTag(site)).toBe('BODY')
    expect(await form.locator('body').evaluate(() => document.activeElement?.tagName)).toBe('BODY')

    await form.getByLabel('Name', { exact: true }).fill('Ada')
    await form.getByLabel('Name', { exact: true }).press('Enter')
    await expect(form.getByRole('heading', { level: 2, name: SECOND })).toBeFocused()
})

test('the preview of the builder moves the focus to the new page too', async ({ page }) => {
    await buildTwoPages(page, 'Preview')
    await page.getByTestId('form-preview').click()
    const dialog = page.getByTestId('form-preview-dialog')
    const name = dialog.getByLabel('Name', { exact: true })
    await expect(dialog.getByRole('heading', { level: 2, name: FIRST })).toBeVisible()
    await expect(dialog.getByRole('heading', { level: 2, name: FIRST })).not.toBeFocused()
    await name.fill('Ada')
    await name.press('Enter')
    await expect(dialog.getByRole('heading', { level: 2, name: SECOND })).toBeFocused()
})
