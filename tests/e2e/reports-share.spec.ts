import type { Page } from '@playwright/test'
import { type NewMember, setPackageAccess, signInOnDevice } from './harness/accounts'
import { expect, type TestServer, test } from './harness/test'
import {
    login,
    loginAs,
    PHONE,
    signInAsCollaborator,
    TEST_COLLABORATOR_NAME,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
} from './helpers'
import { pressToolbar } from './report-view-helpers'
import {
    ACTIVITY_SOURCE,
    addColumn,
    chooseOption,
    FLOORS_SOURCE,
    hubRow,
    openReportsHub,
    rowMenu,
    SALES_SOURCE,
    SHIPPED_TITLE,
    saveNewReport,
    seedGroup,
    seedReports,
    seedShares,
    seedStub,
    startReport,
    TEAMS_SOURCE,
    uniqueName,
} from './reports-helpers'

/**
 * Sharing, publishing and the hub's actions, against the salesstub package. The
 * seeded owner (an admin) shares and publishes; the seeded collaborator (a member)
 * receives. Each adds a sale whose customer is unique to the test, so "sees only
 * their data" is checked by name: `salesstub/sales` lets each user read only their
 * own rows.
 *
 * The seed environment `test-reports-hub` has one report whose source no package
 * provides. A report becomes broken when a package is removed, which CI cannot do.
 */
test.use({ seedEnv: 'test-reports-hub' })

async function ownerReport(page: Page, customer: string) {
    await login(page)
    const team = uniqueName('Team')
    await seedStub(page, {
        teams: [{ name: team }],
        sales: [{ team, customer, amount: 1000, cost: 0, day: '2026-01-05' }],
    })
    await openReportsHub(page)
    await startReport(page, SALES_SOURCE)
    await addColumn(page, ['amount'])
    await chooseOption(page, 'report-builder-column-1-aggregate', 'sum')
    const title = uniqueName('Shared report')
    await saveNewReport(page, title)
    return title
}

// raw write: the screens of the groups have their own spec, so the person leaves with a write, as the seeded owner
async function removeFromGroup(server: TestServer, user: string) {
    const owner = await server.signInAs(TEST_USER_EMAIL)
    const send = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
        const response = await owner.fetch(`/api/ferrobase/v1/records/${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify(body),
        })
        if (!response.ok) throw new Error(`the server refused: ${await response.text()}`)
        return response.json()
    }
    const found: { records: { id: string; user: string }[] } = await send('query', {
        collection: 'group_members',
        limit: 1000,
    })
    const row = found.records.find(record => record.user === user)
    if (!row) throw new Error('the person is in no group')
    await send(
        'write',
        { ops: [{ op: 'delete', collection: 'group_members', id: row.id }] },
        { 'Idempotency-Key': `remove-${row.id}` }
    )
}

async function openShare(page: Page) {
    await pressToolbar(page, 'report-share-open', 'Share')
    await expect(page.getByTestId('report-share-dialog')).toBeVisible()
}

test.describe('sharing reports', () => {
    test('a viewer sees only their own rows, cannot edit, saves a copy, and loses a removed share at once', async ({
        page,
        server,
        browser,
        newMember,
    }) => {
        const ownerCustomer = uniqueName('Owner customer')
        const title = await ownerReport(page, ownerCustomer)
        await openShare(page)
        await expect(page.getByTestId('report-share-note')).toHaveText(
            'Each person sees only the data they can access.'
        )
        await page.getByTestId('report-share-search').fill(TEST_COLLABORATOR_NAME.slice(0, 6))
        await page
            .getByTestId('report-share-dialog')
            .locator('[data-testid^="report-share-candidate-"]')
            .filter({ hasText: TEST_COLLABORATOR_NAME })
            .click()
        const shareRow = page
            .getByTestId('report-share-dialog')
            .locator('[data-testid^="report-share-row-"]')
            .filter({ hasText: TEST_COLLABORATOR_NAME })
        await expect(shareRow).toContainText('Viewer')
        await page.getByTestId('report-share-done').click()

        const { page: c, close } = await signInAsCollaborator(page)
        try {
            const collabCustomer = uniqueName('Collab customer')
            const team = uniqueName('Collab team')
            await seedStub(c, {
                teams: [{ name: team }],
                sales: [
                    { team, customer: collabCustomer, amount: 500, cost: 0, day: '2026-01-06' },
                ],
            })
            await openReportsHub(c)
            await c.getByTestId('reports-hub-tab-shared').click()
            await hubRow(c, title).click()
            const table = c.getByTestId('report-table')
            await expect(table.getByText(collabCustomer, { exact: true })).toBeVisible()
            await expect(table.getByText(ownerCustomer, { exact: true })).toHaveCount(0)
            await expect(c.getByTestId('report-edit-open')).toHaveCount(0)

            // Save as keeps a copy the viewer owns and can edit.
            await pressToolbar(c, 'report-save-as', 'Save as…')
            const saveAs = c.getByRole('textbox', { name: 'Save as', exact: true })
            await expect(saveAs).toHaveValue(`Copy of ${title}`)
            await saveAs.fill(`${title} copy`)
            await saveAs.press('Enter')
            await expect(c.getByTestId('report-title')).toHaveText(`${title} copy`)
            await expect(c.getByTestId('report-edit-open')).toBeVisible()

            // Back goes to the shared report the copy was made from; the owner removes the share.
            await c.getByTestId('report-back').click()
            await expect(c.getByTestId('report-title')).toHaveText(title)
            await expect(c.getByTestId('report-table')).toBeVisible()
            await openShare(page)
            await shareRow.locator('[data-testid^="report-share-row-remove-"]').click()
            await expect(shareRow).toHaveCount(0)
            await expect(c.getByTestId('report-no-access')).toHaveText(
                'You no longer have access to this report'
            )
        } finally {
            await close()
        }

        // A share with a group goes too, for a person who leaves the group
        const group = uniqueName('Crew')
        const account = await newMember()
        await seedGroup(server, group, account.id)
        await page
            .getByTestId('report-share-dialog')
            .getByRole('button', { name: 'Add group', exact: true })
            .click()
        await page.getByTestId('group-picker-role-viewer').click()
        await page.getByRole('button', { name: `Add ${group}`, exact: true }).click()
        const context = await browser.newContext()
        try {
            const member = await context.newPage()
            await loginAs(member, account.email, account.password)
            await openReportsHub(member)
            await member.getByTestId('reports-hub-tab-shared').click()
            await hubRow(member, title).click()
            await expect(member.getByTestId('report-title')).toHaveText(title)
            await removeFromGroup(server, account.id)
            await expect(member.getByTestId('report-no-access')).toHaveText(
                'You no longer have access to this report'
            )
        } finally {
            await context.close()
        }
    })

    test('a source that does not serve the reader says why, with no Retry', async ({
        page,
        server,
        newMember,
    }) => {
        const guest = await newMember('guest')
        // A report of an app that the reader has no access to does not open, and a guest starts with no app
        await setPackageAccess(server, guest.id, 'salesstub', 'readonly')
        const title = uniqueName('Floors')
        const [report = ''] = await seedReports(server, [{ title, source: FLOORS_SOURCE }])
        await seedShares(server, [{ report, role: 'viewer', user: guest.id }])
        await loginAs(page, guest.email, guest.password, { startAt: `/a/reports/${report}` })
        await expect(page.getByTestId('report-refused')).toHaveText(
            'The floor list is for members.'
        )
        await expect(page.getByTestId('report-retry')).toHaveCount(0)
        await expect(page.getByTestId('report-no-access')).toHaveCount(0)
    })

    test('an admin publishes a report to every member, and unpublishes it from the hub', async ({
        page,
    }) => {
        const title = await ownerReport(page, uniqueName('Published customer'))
        await openShare(page)
        await page.getByTestId('report-share-publish').click()
        await page.getByTestId('report-share-done').click()

        const { page: c, close } = await signInAsCollaborator(page)
        try {
            await openReportsHub(c)
            await c.getByTestId('reports-hub-tab-published').click()
            await expect(hubRow(c, title)).toBeVisible()

            await page.getByTestId('report-back').click()
            await rowMenu(page, title).click()
            await page.getByTestId('reports-hub-action-unpublish').click()
            await expect(hubRow(c, title)).toHaveCount(0)
        } finally {
            await close()
        }
    })

    // `member-remove.spec.ts` removes a person through the screens, and `offboard.test.ts` proves the delete of the report
    for (const { layout, viewport } of [
        { layout: 'wide', viewport: { width: 1280, height: 720 } },
        { layout: 'phone', viewport: PHONE },
    ]) {
        test(`an admin with no share is asked before the unpublish, ${layout}`, async ({
            page,
            server,
            newMember,
        }) => {
            const admin = await server.signInAs(TEST_USER_EMAIL)
            const sharedBy = async (author: NewMember, title: string) => {
                const reports = [{ title, source: FLOORS_SOURCE }]
                const [report = ''] = await seedReports(server, reports, author.email)
                const share = { report, role: 'editor' as const, user: admin.id }
                await seedShares(server, [share], author.email)
                return title
            }
            const kept = await sharedBy(await newMember(), uniqueName('Of a member'))
            const leaver = await newMember()
            const left = await sharedBy(leaver, uniqueName('Of a removed person'))
            const owner = { id: admin.id, email: TEST_USER_EMAIL, password: TEST_USER_PASSWORD }
            // raw write: the test is about the unpublish, and the removal of a member has its own specs
            await (await signInOnDevice(server, owner)).admin.remove(leaver.id, {})

            await login(page)
            await openReportsHub(page)
            await page.setViewportSize(viewport)
            await page.getByTestId('reports-hub-tab-shared').click()

            // In the share dialog, the admin publishes each report, and removes the share that made them an editor
            const publish = page.getByTestId('report-share-publish')
            const confirm = page.getByTestId('report-unpublish-confirm')
            const question = page.getByTestId('confirm-dialog-body')
            const loseShare = async (title: string) => {
                await rowMenu(page, title).click()
                await page.getByTestId('reports-hub-action-share').click()
                await publish.click()
                await expect(publish).toBeChecked()
                await page
                    .getByTestId('report-share-dialog')
                    .locator('[data-testid^="report-share-row-remove-"]')
                    .click()
                await expect(page.getByTestId('report-share-search')).toHaveCount(0)
            }
            await loseShare(left)
            await publish.click()
            await expect(question).toHaveText(
                'You lose this report. Its owner was removed. If nobody has a share, nobody can open this report as a draft. It is then deleted.'
            )
            await page.getByRole('button', { name: 'Cancel', exact: true }).click()
            await expect(confirm).toHaveCount(0)
            await expect(publish).toBeChecked()
            await publish.click()
            await confirm.click()
            await expect(page.getByTestId('report-share-gone')).toBeVisible()
            await page.getByTestId('report-share-done').click()

            await loseShare(kept)
            await page.getByTestId('report-share-done').click()
            await page.getByTestId('reports-hub-tab-published').click()
            await rowMenu(page, kept).click()
            await page.getByTestId('reports-hub-action-unpublish').click()
            await expect(question).toHaveText(
                'You lose this report. It is a draft again. Only its owner and the people with a share can open it.'
            )
            await confirm.click()
            await expect(hubRow(page, kept)).toHaveCount(0)
        })
    }

    test('Duplicate opens a copy, and Delete removes it after a confirm', async ({ page }) => {
        const title = await ownerReport(page, uniqueName('Copied customer'))
        await page.getByTestId('report-back').click()
        await rowMenu(page, title).click()
        await page.getByTestId('reports-hub-action-duplicate').click()
        await expect(page.getByTestId('report-title')).toHaveText(`Copy of ${title}`)
        await page.getByTestId('report-back').click()
        const copy = hubRow(page, `Copy of ${title}`)
        await rowMenu(page, `Copy of ${title}`).click()
        await page.getByTestId('reports-hub-action-delete').click()
        await page.getByTestId('reports-hub-delete-confirm').click()
        await expect(copy).toHaveCount(0)
        await expect(hubRow(page, title)).toHaveCount(1)
    })

    test('on a phone the row menu and the share dialog are sheets; Duplicate and Delete work', async ({
        page,
    }) => {
        const title = await ownerReport(page, uniqueName('Phone customer'))
        await page.getByTestId('report-back').click()
        await expect(hubRow(page, title)).toBeVisible()
        await page.setViewportSize({ width: 390, height: 844 })

        // The row menu is a sheet titled with the report; Share opens the dialog as a sheet.
        await rowMenu(page, title).click()
        const actions = page.getByTestId('reports-hub-row-actions')
        await expect(actions.getByTestId('sheet-handle')).toBeVisible()
        await expect(actions.getByText(title, { exact: true })).toBeVisible()
        await expect.poll(async () => (await actions.boundingBox())?.width).toBe(390)
        const share = page.getByTestId('reports-hub-action-share')
        await expect(share).toBeVisible()
        await expect(page.getByTestId('reports-hub-action-publish')).toBeVisible()
        await share.click()
        const dialog = page.getByTestId('report-share-dialog')
        await expect(dialog).toBeVisible()
        await expect(dialog).toContainText(`Share “${title}”`)
        await expect.poll(async () => (await dialog.boundingBox())?.width).toBe(390)
        await expect(page.getByTestId('report-share-note')).toBeVisible()
        await page.getByTestId('report-share-done').click()
        await expect(dialog).toHaveCount(0)

        await rowMenu(page, title).click()
        await page.getByTestId('reports-hub-action-duplicate').click()
        await expect(page.getByTestId('report-title')).toHaveText(`Copy of ${title}`)
        await page.getByTestId('report-back').click()
        const copy = hubRow(page, `Copy of ${title}`)
        await rowMenu(page, `Copy of ${title}`).click()
        await page.getByTestId('reports-hub-action-delete').click()
        await page.getByTestId('reports-hub-delete-confirm').click()
        await expect(copy).toHaveCount(0)
        await expect(hubRow(page, title)).toHaveCount(1)
    })

    test('a report whose source is gone is marked broken and names what is missing', async ({
        page,
    }) => {
        const title = 'Broken report'
        await login(page)
        await openReportsHub(page)
        const row = hubRow(page, title)
        await expect(row.locator('[data-testid^="reports-hub-broken-"]')).toHaveText('Broken')
        // The server refuses a copy of a report that cannot run, so none is offered.
        await rowMenu(page, title).click()
        await expect(page.getByTestId('reports-hub-action-open')).toBeVisible()
        await expect(page.getByTestId('reports-hub-action-duplicate')).toHaveCount(0)
        await page.getByTestId('reports-hub-action-open').click()
        await expect(page.getByTestId('report-missing')).toContainText(
            'the source "salesstub.gone" does not exist'
        )
        // Its owner cannot design it either: the builder needs the source.
        await expect(page.getByTestId('report-missing-note')).toHaveText(
            'This kind of report is not installed'
        )
        await expect(page.getByTestId('report-missing-edit')).toHaveCount(0)
        // The toolbar's last action is in view, so none is folded into More actions.
        await expect(page.getByTestId('report-copy-link')).toBeVisible()
        await expect(page.getByTestId('report-edit-open')).toHaveCount(0)
    })

    test('a package link shows only that package’s reports and sources', async ({ page }) => {
        await login(page, { startAt: '/a/reports?package=salesstub' })
        await expect(page.getByTestId('reports-hub-filter')).toContainText('Sales Stub')
        await page.getByTestId('reports-hub-new').click()
        const dialog = page.getByTestId('reports-new-dialog')
        const stubSources = [SALES_SOURCE, TEAMS_SOURCE, ACTIVITY_SOURCE, FLOORS_SOURCE]
        await expect(dialog.locator('[data-testid^="reports-new-source-"]')).toHaveCount(
            stubSources.length
        )
        for (const key of stubSources) {
            await expect(dialog.getByTestId(`reports-new-source-${key}`)).toBeVisible()
        }
        await page.keyboard.press('Escape')
        await page.getByTestId('reports-hub-show-all').click()
        await expect(page.getByTestId('reports-hub-filter')).toHaveCount(0)
        await expect(page.getByTestId('reports-hub-tab-mine')).toBeVisible()
    })

    // D2: a package's link lists every report of the package its reader can open
    // (shared with them, published, their own) in one list, with no tab to press. A
    // share made while the list is open shows at once. The phone hub draws its rows as
    // cards (HubList isPhone), so the list is read at a phone width too.
    test('a package link lists the package’s shared and published reports with no tabs', async ({
        page,
    }) => {
        const title = await ownerReport(page, uniqueName('Package customer'))
        const { page: c, close } = await signInAsCollaborator(page, {
            startAt: '/a/reports?package=salesstub',
        })
        try {
            await expect(c.getByTestId('reports-hub-filter')).toContainText('Sales Stub')
            await expect(c.getByTestId('reports-hub-tab-mine')).toHaveCount(0)
            await expect(hubRow(c, SHIPPED_TITLE)).toBeVisible()
            await expect(hubRow(c, title)).toHaveCount(0)

            await openShare(page)
            await page.getByTestId('report-share-search').fill(TEST_COLLABORATOR_NAME.slice(0, 6))
            await page
                .getByTestId('report-share-dialog')
                .locator('[data-testid^="report-share-candidate-"]')
                .filter({ hasText: TEST_COLLABORATOR_NAME })
                .click()
            await page.getByTestId('report-share-done').click()
            await expect(hubRow(c, title)).toBeVisible()

            await c.setViewportSize({ width: 390, height: 844 })
            await expect(hubRow(c, title)).toBeVisible()
            await expect(hubRow(c, SHIPPED_TITLE)).toBeVisible()
            await expect(c.getByTestId('reports-hub-tab-shared')).toHaveCount(0)
            await hubRow(c, title).click()
            await expect(c.getByTestId('report-title')).toHaveText(title)
        } finally {
            await close()
        }
    })
})
