/** The Publish tab of the builder: what it keeps, what it says, and who sees it. */
import type { Browser, Page } from '@playwright/test'
import type { NewMember } from './harness/accounts'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import { login, loginAs, openSettings, settingsLink } from './helpers'
import { savePublication } from './public-form-helpers'
import { createForm, openFormsSettings } from './web-forms-helpers'

async function openPublishTab(page: Page) {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `Publish ${Date.now()}`)
    await page.getByTestId('form-tab-publish').click()
    await expect(page.getByTestId('web-form-publish')).toBeVisible()
}

const message = (page: Page) => page.getByTestId('web-form-confirmation-input')
const messageNote = (page: Page) => page.getByTestId('web-form-confirmation-input-note')
const days = (page: Page) => page.getByTestId('web-form-retention')
const saveButton = (page: Page) => page.getByTestId('web-form-save')

/** A second admin, in a browser of their own, on the Publish tab that `page` shows. */
async function openAsSecondAdmin(page: Page, browser: Browser, admin: NewMember) {
    const context = await browser.newContext()
    const other = await context.newPage()
    await loginAs(other, admin.email, admin.password, { startAt: page.url() })
    await other.getByTestId('form-tab-publish').click()
    await expect(other.getByTestId('web-form-embed-code')).toBeVisible()
    return other
}

test('a typed text stays when another admin saves, and a note has the text of the other', async ({
    page,
    browser,
    newMember,
}) => {
    await openPublishTab(page)
    await savePublication(page)
    const other = await openAsSecondAdmin(page, browser, await newMember('admin'))
    await message(page).fill('My own words')
    await message(other).fill('Their words')
    await days(other).fill('30')
    await savePublication(other)

    const note = messageNote(page)
    await expect(note).toHaveText('Another person changed this to Their words')
    await expect(note).toHaveRole('alert')
    await expect(message(page)).toHaveAccessibleDescription(
        'Another person changed this to Their words'
    )
    await expect(message(page)).toHaveValue('My own words')
    // A field that the user did not change follows, with no note
    await expect(days(page)).toHaveValue('30')
    await expect(page.getByTestId('web-form-retention-note')).toHaveCount(0)

    // A long text is cut, and a press shows all of it
    const long = `${'Thank you for your order. '.repeat(8)}Bring this number.`
    await message(other).fill(long)
    await savePublication(other)
    await expect(note).toContainText('Thank you')
    await expect(note).not.toContainText('Bring this number.')
    await page.getByRole('button', { name: /^Show all of / }).click()
    await expect(note).toHaveText(`Another person changed this to ${long}`)

    await savePublication(page)
    await expect(note).toHaveCount(0)
    await expect(message(other)).toHaveValue('My own words')
    await expect(days(other)).toHaveValue('30')
    await other.context().close()
})

test('a typed text that the other admin saved too is no change', async ({
    page,
    browser,
    newMember,
}) => {
    await openPublishTab(page)
    await savePublication(page)
    const other = await openAsSecondAdmin(page, browser, await newMember('admin'))
    await message(page).fill('The same words')
    await expect(saveButton(page)).toBeEnabled()
    await message(other).fill('The same words')
    await savePublication(other)
    await expect(saveButton(page)).toBeDisabled()

    await message(other).fill('Later words')
    await savePublication(other)
    await expect(message(page)).toHaveValue('Later words')
    await days(page).fill('30')
    await savePublication(page)
    await expect(days(other)).toHaveValue('30')
    await expect(message(other)).toHaveValue('Later words')
    await other.context().close()
})

test('a text that is typed during the save stays a change', async ({ page }) => {
    const writes = await holdWrites(page)
    await openPublishTab(page)
    await savePublication(page)
    writes.start()
    await message(page).fill('First words')
    await saveButton(page).click()
    await writes.arrived()
    await message(page).fill('Second words')
    await days(page).fill('30')
    await writes.accept()
    writes.stop()
    await expect(saveButton(page)).toBeEnabled()
    await expect(message(page)).toHaveValue('Second words')
    await expect(days(page)).toHaveValue('30')
    await expect(messageNote(page)).toHaveCount(0)
    await savePublication(page)
})

test('after a refused save the text can be saved again, and leaving asks', async ({ page }) => {
    const writes = await holdWrites(page)
    await openPublishTab(page)
    await savePublication(page)
    writes.start()
    await message(page).fill('Refused words')
    await saveButton(page).click()
    await writes.refuse({ code: 'forbidden', message: 'You cannot change this now' })
    writes.stop()
    await expect(page.getByText('You cannot change this now')).toBeVisible()
    await expect(message(page)).toHaveValue('Refused words')
    await expect(messageNote(page)).toHaveCount(0)
    await expect(saveButton(page)).toBeEnabled()

    await page.getByTestId('form-back').click()
    await expect(page.getByText('Discard changes?')).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await savePublication(page)
    await expect(message(page)).toHaveValue('Refused words')
})

test('a save writes only what its admin changed, after both saved', async ({ page }) => {
    await openPublishTab(page)
    await savePublication(page)
    const other = await page.context().newPage()
    // The one legitimate goto: the first load of a new tab
    await other.goto(page.url())
    await other.getByTestId('form-tab-publish').click()

    await message(other).fill('First message')
    await savePublication(other)
    await expect(message(page)).toHaveValue('First message')
    await message(page).fill('The newest message')
    await savePublication(page)
    // A save does not hide what another admin saves after it
    await expect(message(other)).toHaveValue('The newest message')

    await days(other).fill('30')
    await savePublication(other)
    await expect(days(page)).toHaveValue('30')
    await expect(message(page)).toHaveValue('The newest message')
    await expect(message(other)).toHaveValue('The newest message')
})

test('the draft stays over a change of tab, and leaving the editor asks', async ({ page }) => {
    await openPublishTab(page)
    const domains = page.getByTestId('web-form-domains')
    await domains.fill('https://example.com')
    await page.getByTestId('form-tab-fields').click()
    await page.getByTestId('form-tab-publish').click()
    await expect(domains).toHaveValue('https://example.com')
    await page.getByTestId('form-back').click()
    await expect(page.getByText('Discard changes?')).toBeVisible()
})

test('an error says no name of the code, and the tab says what is not there yet', async ({
    page,
}) => {
    await openPublishTab(page)
    await page.getByTestId('web-form-retention').fill('0')
    await page.getByTestId('web-form-save').click()
    const panel = page.getByTestId('web-form-publish')
    await expect(panel).toContainText('Give a whole number from 1 to 3650')
    await expect(panel).not.toContainText('retentionDays')

    await page.getByTestId('web-form-retention').fill('90')
    await savePublication(page)
    await panel.getByRole('button', { name: 'Open help' }).click()
    await expect(page.getByText('To publish a web form')).toBeVisible()
})

// Only the server knows its address, so it refuses such a site, and the text comes to the field
test('a site of the same site as the server is refused at its field', async ({ page, baseURL }) => {
    await openPublishTab(page)
    const site = `${new URL(baseURL ?? '').protocol}//${new URL(baseURL ?? '').hostname}:4999`
    const domains = page.getByTestId('web-form-domains')
    await domains.fill(site)
    await saveButton(page).click()
    await expect(domains).toHaveAccessibleDescription(
        new RegExp(`"${site}" is on the same site as this server`)
    )
    await expect(domains).toHaveAttribute('aria-invalid', 'true')
    await expect(domains).toHaveValue(site)

    await domains.fill('https://example.com')
    await savePublication(page)
    await expect(domains).not.toHaveAttribute('aria-invalid', 'true')
})

test('Copy embed code puts the code that shows on the clipboard', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await openPublishTab(page)
    await savePublication(page)
    const code = page.getByTestId('web-form-embed-code')
    await expect(code).toContainText('/p/forms/')

    await page.getByRole('button', { name: 'Copy embed code', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Copied', exact: true })).toBeVisible()
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied).toBe(await code.textContent())
})

test('a member sees no control of a form', async ({ page, newMember }) => {
    const member = await newMember('member')
    // An address of the builder that somebody sent them
    await loginAs(page, member.email, member.password, { startAt: '/a/settings/forms' })
    await expect(page.getByText('Only an owner or admin can change this.')).toBeVisible()
    await expect(page.getByTestId('forms-new')).toHaveCount(0)

    await openSettings(page)
    await expect(settingsLink(page, 'Labels')).toBeVisible()
    await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
    await expect(settingsLink(page, 'Forms')).toHaveCount(0)
})
