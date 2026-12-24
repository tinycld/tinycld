/** The Publish tab of the builder: what it keeps, what it says, and who sees it. */
import { expect, test } from './harness/test'
import { login, loginAs, openSettings } from './helpers'
import { savePublication } from './public-form-helpers'
import { createForm, openFormsSettings } from './web-forms-helpers'

async function openPublishTab(page: Parameters<typeof login>[0]) {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, `Publish ${Date.now()}`)
    await page.getByTestId('form-tab-publish').click()
    await expect(page.getByTestId('web-form-publish')).toBeVisible()
}

test('text that is typed stays when another tab saves', async ({ page }) => {
    await openPublishTab(page)
    await savePublication(page)
    const confirmation = page.getByTestId('web-form-confirmation-input')
    await confirmation.fill('My own words')

    const other = await page.context().newPage()
    // The one legitimate goto: the first load of a new tab
    await other.goto(page.url())
    await other.getByTestId('form-tab-publish').click()
    await other.getByTestId('web-form-retention').fill('30')
    await savePublication(other)

    await expect(page.getByTestId('form-changed-elsewhere')).toBeVisible()
    await expect(confirmation).toHaveValue('My own words')
    await expect(page.getByTestId('web-form-retention')).toHaveValue('30')
    await savePublication(page)
    await expect(page.getByTestId('form-changed-elsewhere')).toHaveCount(0)
    await expect(other.getByTestId('web-form-confirmation-input')).toHaveValue('My own words')
    await expect(other.getByTestId('web-form-retention')).toHaveValue('30')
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
    await expect(panel).toContainText('Other sites cannot show a form yet.')
    await panel.getByRole('button', { name: 'Open help' }).click()
    await expect(page.getByText('To publish a web form')).toBeVisible()
})

test('a member sees no control of a form', async ({ page, newMember }) => {
    const member = await newMember('member')
    await loginAs(page, member.email, member.password)
    await openSettings(page)
    const index = page.getByTestId('settings-index')
    await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
    await expect(index.getByRole('link', { name: 'Forms', exact: true })).toHaveCount(0)

    // An address of the builder that somebody sent them
    await page.evaluate(() => {
        history.pushState({}, '', '/a/settings/forms')
        dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(index).toBeHidden()
    await expect(page.getByTestId('forms-new')).toHaveCount(0)
})
