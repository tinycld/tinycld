// The list of the reports and the share dialog. The report screen and the builder have their own specs.
import type { Browser, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import {
    login,
    loginAs,
    PHONE,
    signInAsCollaborator,
    TEST_COLLABORATOR_NAME,
    TEST_USER_NAME,
} from './helpers'
import { hubAction, hubRow, rowMenu, seedGroup, seedReports, uniqueName } from './reports-helpers'

// The seed of this environment has the broken report
test.use({ seedEnv: 'test-reports-hub' })

const HUB = '/a/reports'
const tab = (page: Page, id: 'mine' | 'shared' | 'published') =>
    page.getByTestId(`reports-hub-tab-${id}`)
const shareDialog = (page: Page) => page.getByTestId('report-share-dialog')
const shareRow = (page: Page, name: string) =>
    shareDialog(page)
        .locator('[data-testid^="report-share-row-"]:not([data-testid*="-role-"])')
        .filter({ has: page.getByText(name, { exact: true }) })

async function openShare(page: Page, title: string) {
    await rowMenu(page, title).click()
    await hubAction(page, 'share').click()
    await expect(shareDialog(page)).toBeVisible()
}

async function addPerson(page: Page, name: string) {
    await page.getByTestId('report-share-search').fill(name.slice(0, 6))
    await shareDialog(page)
        .locator('[data-testid^="report-share-candidate-"]')
        .filter({ hasText: name })
        .click()
    await expect(shareRow(page, name)).toContainText('Viewer')
}

async function openAs(browser: Browser, account: { email: string; password: string }) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await loginAs(page, account.email, account.password, { startAt: HUB })
    return { page, close: () => context.close() }
}

test('the hub has three tabs, and marks a broken report that it offers no copy of', async ({
    page,
}) => {
    await login(page, { startAt: HUB })
    await expect(page.getByTestId('reports-hub-heading')).toHaveText('Reports')
    await expect(tab(page, 'mine')).toHaveAttribute('aria-selected', 'true')

    const broken = hubRow(page, 'Broken report')
    await expect(broken.locator('[data-testid^="reports-hub-broken-"]')).toHaveText('Broken')
    await rowMenu(page, 'Broken report').click()
    await expect(hubAction(page, 'open')).toBeVisible()
    await expect(hubAction(page, 'rename')).toBeVisible()
    await expect(hubAction(page, 'duplicate')).toHaveCount(0)
    await page.keyboard.press('Escape')

    await tab(page, 'shared').click()
    await expect(page.getByTestId('reports-hub-empty')).toHaveText(
        'No one has shared a report with you.'
    )
    await expect(page).toHaveURL(/\?tab=shared$/)
    await tab(page, 'published').click()
    await expect(page.getByTestId('reports-hub-empty')).toHaveText('No reports are published.')
    await tab(page, 'mine').click()
    await expect(broken).toBeVisible()

    await broken.click()
    await expect(page).toHaveURL(/\/a\/reports\/[^/?]+$/)
})

test('the owner renames, duplicates and deletes a report from its menu', async ({
    page,
    server,
}) => {
    const title = uniqueName('Sales')
    await seedReports(server, [{ title }])
    await login(page, { startAt: HUB })

    const renamed = uniqueName('Renamed')
    await rowMenu(page, title).click()
    await hubAction(page, 'rename').click()
    const field = page.getByRole('textbox', { name: 'Rename report', exact: true })
    await expect(field).toHaveValue(title)
    await field.fill('  ')
    await expect(page.getByTestId('reports-hub-rename-confirm')).toBeDisabled()
    await field.fill(renamed)
    await field.press('Enter')
    await expect(field).toHaveCount(0)
    await expect(hubRow(page, renamed)).toBeVisible()
    await expect(hubRow(page, title)).toHaveCount(0)

    await rowMenu(page, renamed).click()
    await hubAction(page, 'duplicate').click()
    // The copy opens. Its screen is not a part of this spec
    await expect(page).toHaveURL(/\/a\/reports\/[^/?]+$/)
    await page.goBack()
    const copy = `Copy of ${renamed}`
    await expect(hubRow(page, copy)).toBeVisible()

    await rowMenu(page, copy).click()
    await hubAction(page, 'delete').click()
    await page.getByTestId('reports-hub-delete-confirm').click()
    await expect(hubRow(page, copy)).toHaveCount(0)
    await expect(hubRow(page, renamed)).toBeVisible()
})

test('an admin publishes a report to every member, and unpublishes it', async ({
    page,
    server,
}) => {
    const title = uniqueName('Published')
    await seedReports(server, [{ title }])
    await login(page, { startAt: HUB })
    const other = await signInAsCollaborator(page, { startAt: `${HUB}?tab=published` })
    try {
        await expect(other.page.getByTestId('reports-hub')).toBeVisible()
        await expect(hubRow(other.page, title)).toHaveCount(0)

        await openShare(page, title)
        await page.getByTestId('report-share-publish').click()
        await page.getByTestId('report-share-done').click()

        await expect(hubRow(other.page, title)).toContainText(TEST_USER_NAME)
        await rowMenu(other.page, title).click()
        await expect(hubAction(other.page, 'duplicate')).toBeVisible()
        for (const id of ['rename', 'share', 'publish', 'unpublish', 'delete']) {
            await expect(hubAction(other.page, id)).toHaveCount(0)
        }
        await other.page.keyboard.press('Escape')

        await rowMenu(page, title).click()
        await expect(hubAction(page, 'publish')).toHaveCount(0)
        await hubAction(page, 'unpublish').click()
        await expect(hubRow(other.page, title)).toHaveCount(0)

        await rowMenu(page, title).click()
        await hubAction(page, 'publish').click()
        await expect(hubRow(other.page, title)).toBeVisible()
    } finally {
        await other.close()
    }
})

test('a shared report shows for a person and for a member of a group, until the share goes', async ({
    page,
    server,
    browser,
    newMember,
}) => {
    const title = uniqueName('Shared')
    const group = uniqueName('Crew')
    // A guest: no published report reaches them, and a share does
    const inGroup = await newMember('guest')
    await seedReports(server, [{ title }])
    await seedGroup(server, group, inGroup.id)
    await login(page, { startAt: HUB })
    const person = await signInAsCollaborator(page, { startAt: `${HUB}?tab=shared` })
    const grouped = await openAs(browser, inGroup)
    try {
        await tab(grouped.page, 'shared').click()
        await expect(grouped.page.getByTestId('reports-hub-empty')).toBeVisible()

        await openShare(page, title)
        await expect(page.getByTestId('report-share-note')).toHaveText(
            'Each person sees only the data they can access.'
        )
        await addPerson(page, TEST_COLLABORATOR_NAME)
        await expect(page.getByTestId('report-share-search')).toHaveValue('')
        await shareDialog(page).getByRole('button', { name: 'Add group', exact: true }).click()
        await page.getByTestId('group-picker-role-viewer').click()
        await page.getByRole('button', { name: `Add ${group}`, exact: true }).click()
        await expect(shareDialog(page).getByText(group, { exact: true })).toBeVisible()

        await expect(hubRow(person.page, title)).toContainText(TEST_USER_NAME)
        await expect(hubRow(grouped.page, title)).toBeVisible()
        await rowMenu(grouped.page, title).click()
        await expect(hubAction(grouped.page, 'open')).toBeVisible()
        for (const id of ['rename', 'share', 'publish', 'delete']) {
            await expect(hubAction(grouped.page, id)).toHaveCount(0)
        }
        await grouped.page.keyboard.press('Escape')

        // An editor may change and share the report. They may not publish or delete it
        await shareRow(page, TEST_COLLABORATOR_NAME)
            .locator('[data-testid^="report-share-row-role-"]')
            .click()
        await page
            .locator('[data-testid^="report-share-row-role-"][data-testid$="-editor"]')
            .click()
        await expect(shareRow(page, TEST_COLLABORATOR_NAME)).toContainText('Editor')
        await rowMenu(person.page, title).click()
        await expect(hubAction(person.page, 'rename')).toBeVisible()
        await expect(hubAction(person.page, 'share')).toBeVisible()
        await expect(hubAction(person.page, 'delete')).toHaveCount(0)
        await expect(hubAction(person.page, 'publish')).toHaveCount(0)
        await person.page.keyboard.press('Escape')

        await shareRow(page, TEST_COLLABORATOR_NAME)
            .locator('[data-testid^="report-share-row-remove-"]')
            .click()
        await expect(shareRow(page, TEST_COLLABORATOR_NAME)).toHaveCount(0)
        await expect(hubRow(person.page, title)).toHaveCount(0)
        await expect(hubRow(grouped.page, title)).toBeVisible()

        await shareDialog(page)
            .getByRole('button', { name: `Remove ${group}` })
            .click()
        await expect(hubRow(grouped.page, title)).toHaveCount(0)
    } finally {
        await person.close()
        await grouped.close()
    }
})

test('a package link lists the reports of that package, with no tabs', async ({ page, server }) => {
    const [ours, theirs] = [uniqueName('Widgets'), uniqueName('Gadgets')]
    await seedReports(server, [{ title: ours }, { title: theirs, source: 'gadgets.parts' }])
    await login(page, { startAt: `${HUB}?package=widgets` })

    await expect(page.getByTestId('reports-hub-filter')).toContainText(
        'Showing reports from widgets'
    )
    await expect(hubRow(page, ours)).toBeVisible()
    await expect(hubRow(page, theirs)).toHaveCount(0)
    await expect(tab(page, 'mine')).toHaveCount(0)

    await page.getByTestId('reports-hub-show-all').click()
    await expect(page.getByTestId('reports-hub-filter')).toHaveCount(0)
    await expect(tab(page, 'mine')).toBeVisible()
    await expect(hubRow(page, theirs)).toBeVisible()
})

// The phone draws cards in place of rows, and the menu and the dialog are sheets
test('on a phone a report is a card, with a sheet for its menu and for sharing', async ({
    page,
    server,
}) => {
    const title = uniqueName('Phone')
    await seedReports(server, [{ title }])
    await page.setViewportSize(PHONE)
    await login(page, { startAt: HUB })

    const card = hubRow(page, title)
    await expect(card).toContainText(TEST_USER_NAME)
    await expect(page.getByTestId('reports-hub-heading-row')).toHaveCount(0)
    await rowMenu(page, title).click()
    const actions = page.getByTestId('reports-hub-row-actions')
    await expect(actions.getByTestId('sheet-handle')).toBeVisible()
    await hubAction(page, 'share').click()
    await expect.poll(async () => (await shareDialog(page).boundingBox())?.width).toBe(PHONE.width)
    await addPerson(page, TEST_COLLABORATOR_NAME)
    await page.getByTestId('report-share-done').click()
    await expect(shareDialog(page)).toHaveCount(0)
    await expect(page).toHaveURL(/\/a\/reports$/)
})
