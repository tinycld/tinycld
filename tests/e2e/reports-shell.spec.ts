// The list of the reports, the share dialog, and the states of the report screen that need no run. The run of a report
// and the builder have their own specs.
import type { Browser, Page } from '@playwright/test'
import { newMemberOf, signInOnDevice } from './harness/accounts'
import { expect, test } from './harness/test'
import {
    appShell,
    login,
    loginAs,
    PHONE,
    signInAsCollaborator,
    signInWith,
    signOut,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_NAME,
    TEST_USER_EMAIL,
    TEST_USER_NAME,
    TEST_USER_PASSWORD,
} from './helpers'
import { pressToolbar } from './report-view-helpers'
import {
    addReturn,
    addSale,
    addSales,
    addTeam,
    buildReports,
    hubAction,
    hubRow,
    openReportStub,
    openReportsHub,
    rowMenu,
    SHIPPED_TITLE,
    seedGroup,
    seedReports,
    seedShares,
    seedStub,
    uniqueName,
} from './reports-helpers'

// The seed of this environment has a report with a source that no package has
test.use({ seedEnv: 'test-reports-hub' })

// The reports that a test makes must not get the mark "broken" during the test
test.beforeEach(async ({ server }) => {
    await buildReports(server)
})

const HUB = '/a/reports'
const tab = (page: Page, id: 'mine' | 'shared' | 'published') =>
    page.getByTestId(`reports-hub-tab-${id}`)
const shareDialog = (page: Page) => page.getByTestId('report-share-dialog')
const shareRow = (page: Page, name: string) =>
    shareDialog(page)
        .locator('[data-testid^="report-share-row-"]:not([data-testid*="-role-"])')
        .filter({ has: page.getByText(name, { exact: true }) })

const rows = (page: Page) =>
    page.locator('[data-testid^="reports-hub-row-"]:not([data-testid*="-menu-"])')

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
    // the address is the subject: the hub keeps its tab there
    await expect(page).toHaveURL(/\?tab=shared$/)
    // The reports that the fixture package ships. No client can delete one
    await tab(page, 'published').click()
    await rowMenu(page, SHIPPED_TITLE).click()
    await expect(hubAction(page, 'duplicate')).toBeVisible()
    await expect(hubAction(page, 'delete')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await tab(page, 'mine').click()
    await expect(broken).toBeVisible()

    await broken.click()
    await expect(page.getByTestId('report-title')).toHaveText('Broken report')
})

test('the owner renames, duplicates and deletes a report from its menu', async ({
    page,
    server,
}) => {
    const title = uniqueName('Sales')
    await seedReports(server, [{ title, description: 'Totals for each month' }])
    await login(page, { startAt: HUB })
    await expect(hubRow(page, title)).toContainText('Totals for each month')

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
    const copy = `Copy of ${renamed}`
    await expect(page.getByTestId('report-title')).toHaveText(copy)
    await page.goBack()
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
        // The list has loaded, so it does not have the report
        await expect(hubRow(other.page, SHIPPED_TITLE)).toBeVisible()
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
    // The report is a draft, so only a share gives it to this member
    const inGroup = await newMember('member')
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
            .getByRole('button', { name: `Remove ${group}`, exact: true })
            .click()
        await expect(hubRow(grouped.page, title)).toHaveCount(0)
    } finally {
        await person.close()
        await grouped.close()
    }
})

test('an editor changes the other shares, and reads their own role as text', async ({
    page,
    server,
    browser,
    newMember,
}) => {
    const title = uniqueName('Edited')
    const group = uniqueName('Editors')
    const inGroup = await newMember('member')
    // A guest is in no group, and reads no group and no membership
    const invited = await newMember('guest')
    const [report = ''] = await seedReports(server, [{ title }])
    const groupId = await seedGroup(server, group, inGroup.id)
    // The owner's side of the dialog has its test above; this one starts with three editors
    const collaborator = await server.signInAs(TEST_COLLABORATOR_EMAIL)
    const guestId = (await server.signInAs(invited.email)).id
    const [direct = ''] = await seedShares(server, [
        { report, user: collaborator.id, role: 'editor' },
        { report, group_id: groupId, role: 'editor' },
        { report, user: guestId, role: 'editor' },
    ])
    const person = await signInAsCollaborator(page, { startAt: `${HUB}?tab=shared` })
    const grouped = await openAs(browser, inGroup)
    const guest = await openAs(browser, invited)
    try {
        const ownRow = person.page.getByTestId(`report-share-row-${direct}`)
        const ownRole = person.page.getByTestId(`report-share-row-role-${direct}`)
        const ownRemove = person.page.getByTestId(`report-share-row-remove-${direct}`)
        const groupRow = (on: Page) => on.getByTestId(`group-grant-row-${groupId}`)
        await openShare(person.page, title)
        await expect(ownRow).toContainText('Editor')
        await expect(ownRole).toHaveCount(0)
        await expect(ownRemove).toHaveAccessibleName(`Remove access of ${TEST_COLLABORATOR_NAME}`)
        // An editor by a direct share writes the group share
        for (const [from, to] of [
            ['Editor', 'Viewer'],
            ['Viewer', 'Editor'],
        ]) {
            await groupRow(person.page)
                .getByRole('button', { name: `Role of ${group}: ${from}` })
                .click()
            await person.page.getByRole('menuitem', { name: to }).click()
            await expect(
                groupRow(person.page).getByRole('button', { name: `Role of ${group}: ${to}` })
            ).toBeVisible()
        }

        await tab(grouped.page, 'shared').click()
        await openShare(grouped.page, title)
        await expect(groupRow(grouped.page)).toContainText('Editor')
        await expect(groupRow(grouped.page).getByRole('button', { name: /^Role of / })).toHaveCount(
            0
        )
        await expect(
            shareDialog(grouped.page).getByRole('button', { name: 'Add group', exact: true })
        ).toBeVisible()

        // A guest who is an editor adds no group, and sees the grant without the name of the group
        await tab(guest.page, 'shared').click()
        await openShare(guest.page, title)
        await expect(groupRow(guest.page)).toContainText('Editor')
        await expect(shareDialog(guest.page).getByText(group, { exact: true })).toHaveCount(0)
        await expect(
            shareDialog(guest.page).getByRole('button', { name: 'Add group', exact: true })
        ).toHaveCount(0)

        // An editor through a group writes the share of a person
        await grouped.page.getByTestId(`report-share-row-role-${direct}`).click()
        await grouped.page.getByTestId(`report-share-row-role-${direct}-viewer`).click()
        await expect(grouped.page.getByTestId(`report-share-row-role-${direct}`)).toContainText(
            'Viewer'
        )

        // The open dialog of a person who is a viewer now offers no change
        await expect(person.page.getByTestId('report-share-search')).toHaveCount(0)
        await expect(ownRow).toContainText('Viewer')
        await expect(ownRole).toHaveCount(0)
        await expect(ownRemove).toHaveCount(0)
    } finally {
        await person.close()
        await grouped.close()
        await guest.close()
    }
})

for (const { loses, ownerGoes } of [
    { loses: 'You lose this report.', ownerGoes: false },
    { loses: 'Nobody can open this report then. It is deleted.', ownerGoes: true },
]) {
    test(`the removal of a share asks first: ${loses}`, async ({ page, server, newMember }) => {
        const author = await newMember()
        const reader = await newMember()
        const group = uniqueName('Readers')
        const groupId = await seedGroup(server, group, reader.id)
        const byName = uniqueName('By name')
        const byGroup = uniqueName('By group')
        const [first = '', second = ''] = await seedReports(
            server,
            [{ title: byName }, { title: byGroup }],
            author.email
        )
        const [direct = ''] = await seedShares(
            server,
            [
                { report: first, user: reader.id, role: 'editor' },
                { report: second, group_id: groupId, role: 'editor' },
            ],
            author.email
        )
        if (ownerGoes) {
            const owner = await server.signInAs(TEST_USER_EMAIL)
            const account = { id: owner.id, email: TEST_USER_EMAIL, password: TEST_USER_PASSWORD }
            // raw write: only the setup, as the owner of the seed. The subject is the share of a reader after it
            await (await signInOnDevice(server, account)).admin.remove(author.id, {})
        }
        await loginAs(page, reader.email, reader.password, { startAt: `${HUB}?tab=shared` })
        const question = page.getByTestId('confirm-dialog-body')

        for (const { title, remove } of [
            { title: byName, remove: page.getByTestId(`report-share-row-remove-${direct}`) },
            {
                title: byGroup,
                remove: page.getByRole('button', { name: `Remove ${group}`, exact: true }),
            },
        ]) {
            await openShare(page, title)
            await remove.click()
            await expect(question).toHaveText(loses)
            await page.getByRole('button', { name: 'Cancel', exact: true }).click()
            await expect(question).toHaveCount(0)
            await expect(remove).toBeVisible()

            await remove.click()
            await page.getByTestId('report-share-remove-confirm').click()
            await expect(page.getByTestId('report-share-gone')).toBeVisible()
            await page.getByTestId('report-share-done').click()
            await expect(hubRow(page, title)).toHaveCount(0)
        }
    })
}

// One `inList` value is one node of a filter, and the server takes 256 nodes
test('the shared tab lists more reports than a filter can name', async ({
    server,
    browser,
    newMember,
}) => {
    const member = await newMember('member')
    const reports = await seedReports(
        server,
        Array.from({ length: 260 }, (_, index) => ({ title: `${uniqueName('Many')} ${index}` }))
    )
    await seedShares(
        server,
        reports.map(report => ({ report, user: member.id, role: 'viewer' as const }))
    )
    const reader = await openAs(browser, member)
    try {
        await tab(reader.page, 'shared').click()
        await expect(rows(reader.page)).toHaveCount(reports.length)
    } finally {
        await reader.close()
    }
})

test('a broken report names what is missing, and runs nothing', async ({ page }) => {
    const runs: string[] = []
    page.on('request', request => {
        if (request.url().includes('/reports/run')) runs.push(request.url())
    })
    await login(page, { startAt: HUB })
    await hubRow(page, 'Broken report').click()

    await expect(page.getByTestId('report-title')).toHaveText('Broken report')
    await expect(page.getByTestId('report-missing')).toContainText(
        'the source "salesstub.gone" does not exist'
    )
    await expect(page.getByTestId('report-missing-edit')).toHaveCount(0)
    await expect(page.getByTestId('report-save-as')).toHaveCount(0)
    expect(runs).toEqual([])

    await page.getByTestId('report-back').click()
    await expect(page.getByTestId('reports-hub-heading')).toBeVisible()
})

test('a report that the reader cannot read says so', async ({ page }) => {
    await login(page, { startAt: `${HUB}/noSuchReport00` })
    await expect(page.getByTestId('report-no-access-message')).toHaveText(
        'You no longer have access to this report'
    )
    await page.getByTestId('report-back').click()
    await expect(page.getByTestId('reports-hub-heading')).toBeVisible()
})

// The answer of the run for the two tests of a refusal: one that the run does not try again
const refuseRuns = (page: Page) =>
    page.route('**/api/salesstub/reports/run**', route => route.fulfill({ status: 501, json: {} }))

test('a refused run shows a message, and the report can still be shared', async ({
    page,
    server,
}) => {
    const title = uniqueName('Refused')
    const [id = ''] = await seedReports(server, [{ title, source: 'salesstub.sales' }])
    await refuseRuns(page)
    await login(page, { startAt: `${HUB}/${id}` })

    await expect(page.getByTestId('report-title')).toHaveText(title)
    await expect(page.getByTestId('report-error-message')).toHaveText('Could not load this report')
    await expect(page.getByTestId('report-loading')).toHaveCount(0)
    await expect(page).toHaveTitle(new RegExp(title))

    await pressToolbar(page, 'report-share-open', 'Share')
    await addPerson(page, TEST_COLLABORATOR_NAME)
    await page.getByTestId('report-share-done').click()
    await expect(shareDialog(page)).toHaveCount(0)
})

test('on a phone the report screen has its actions in a menu', async ({ page, server }) => {
    const title = uniqueName('Phone screen')
    const [id = ''] = await seedReports(server, [{ title, source: 'salesstub.sales' }])
    await page.setViewportSize(PHONE)
    await refuseRuns(page)
    await login(page, { startAt: `${HUB}/${id}` })

    await expect(page.getByTestId('report-title')).toHaveText(title)
    await expect(page.getByTestId('report-error')).toBeVisible()
    await pressToolbar(page, 'report-share-open', 'Share')
    await expect.poll(async () => (await shareDialog(page).boundingBox())?.width).toBe(PHONE.width)
})

// The descriptions of this list are more than one answer of an aggregate takes (1 MiB)
test('a list with too much text in its descriptions shows without them', async ({
    browser,
    server,
    newMember,
}) => {
    const member = await newMember('member')
    const description = '€'.repeat(2_000)
    const titles = Array.from({ length: 200 }, (_, index) => `${uniqueName('Long')} ${index}`)
    await seedReports(
        server,
        titles.map(title => ({ title, description })),
        member.email
    )
    const reader = await openAs(browser, member)
    try {
        await expect(rows(reader.page)).toHaveCount(titles.length)
        await expect(reader.page.getByText(description)).toHaveCount(0)
    } finally {
        await reader.close()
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

// The specs of the report screen make their data on the screen of the fixture package
test('the sales stub saves teams, sales and returns, and links to the hub', async ({ page }) => {
    const [team, other] = [uniqueName('Team'), uniqueName('Other team')]
    const sale = { team, amount: 1234, cost: 1000, day: '2026-02-01' }
    await login(page)
    await openReportStub(page)

    await addTeam(page, team, 'none')
    await addSale(page, { ...sale, customer: 'Ada', status: 'paid' })
    await addReturn(page, { team, customer: 'Ada', amount: 100, day: '2026-02-02' })
    await addSales(page, {
        team,
        customerPrefix: 'Bulk',
        count: 2,
        firstDay: '2026-02-03',
        firstAmount: 100,
        cost: 0,
        quantity: 1,
    })
    await seedStub(page, {
        teams: [{ name: other, region: 'south' }],
        sales: [{ ...sale, team: other, customer: 'Bo' }],
        returns: [{ team, customer: 'Cy', amount: 1, day: '2026-02-04' }],
    })

    await openReportsHub(page)
    await expect(tab(page, 'mine')).toHaveAttribute('aria-selected', 'true')
})

test('the hub shows when this device last ran a report, also on a card of a phone', async ({
    page,
}) => {
    await login(page)
    await openReportsHub(page)
    await tab(page, 'published').click()
    await expect(hubRow(page, SHIPPED_TITLE)).toContainText('Never')

    await hubRow(page, SHIPPED_TITLE).click()
    // Export works once the report has run
    await expect(page.getByTestId('report-export-open')).toBeEnabled()
    await page.getByTestId('report-back').click()
    await expect(hubRow(page, SHIPPED_TITLE)).toContainText('just now')
    await expect(hubRow(page, SHIPPED_TITLE)).not.toContainText('Never')

    // The card of a phone is another component than the row
    await page.setViewportSize(PHONE)
    await expect(page.getByTestId('reports-hub-heading-row')).toHaveCount(0)
    await expect(hubRow(page, SHIPPED_TITLE)).toContainText('just now')
})

test('a sign-out removes what this device knows of the reports that the person ran', async ({
    page,
    server,
}) => {
    const first = await newMemberOf(server)
    const second = await newMemberOf(server)
    const saved = () =>
        page.evaluate(() => JSON.stringify(Object.entries(localStorage).map(entry => entry.join())))

    await loginAs(page, first.email, first.password)
    await openReportsHub(page)
    await tab(page, 'published').click()
    await hubRow(page, SHIPPED_TITLE).click()
    await expect(page.getByTestId('report-export-open')).toBeEnabled()
    const report = new URL(page.url()).pathname.split('/').at(-1) ?? ''
    await expect.poll(saved).toContain(report)

    await page.getByTestId('report-back').click()
    await signOut(page)
    await signInWith(page, second.email, second.password)
    await expect(appShell(page)).toBeVisible()
    expect(await saved()).not.toContain(report)
    expect(await saved()).not.toContain(first.id)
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
    await expect(card).toBeVisible()
})
