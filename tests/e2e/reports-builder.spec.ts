// The report builder: its keys, its draft while the frame around it changes, its refusals, and a change by another
// person.
import type { Browser, Page } from '@playwright/test'
import { expect, type TestServer, test } from './harness/test'
import {
    login,
    loginAs,
    PHONE,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_NAME,
    TEST_COLLABORATOR_PASSWORD,
} from './helpers'
import {
    addColumn,
    hubAction,
    rowMenu,
    seedReports,
    seedShares,
    TEAMS_SOURCE,
    uniqueName,
} from './reports-helpers'

test.use({ seedEnv: 'test-reports-hub' })

const HUB = '/a/reports'
const CATALOG = '**/api/core/reports/sources**'

/** Keeps the writes of the page from the server while `hold` is in force. Call it before the page loads. */
async function writeGate(page: Page) {
    const held: (() => void)[] = []
    let isHolding = false
    await page.routeWebSocket(/.*/, socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            if (isHolding && String(message).includes('"t":"write"'))
                held.push(() => server.send(message))
            else server.send(message)
        })
    })
    return {
        hold: () => {
            isHolding = true
        },
        release: () => {
            isHolding = false
            for (const send of held.splice(0)) send()
        },
    }
}

/**
 * Keeps the live changes from the page, as a slow connection does, so it does not learn what another person saved. A new
 * read still gets its answer. Call it before the page loads.
 */
async function holdLiveChanges(page: Page) {
    await page.routeWebSocket(/.*/, socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => server.send(message))
        server.onMessage(message => {
            const { t } = JSON.parse(String(message)) as { t: string }
            if (t !== 'change' && t !== 'delta') socket.send(message)
        })
    })
}

const builder = (page: Page) => page.getByTestId('report-builder')
const titleInput = (page: Page) => page.getByTestId('report-builder-title')
const picker = (page: Page) => page.getByTestId('report-builder-picker')
const save = (page: Page) => page.getByTestId('report-builder-save')
const columns = (page: Page) =>
    page.locator('[data-testid^="report-builder-column-"][data-testid$="-label"]')

/** A saved report over the teams with one column, which the builder can save again. */
async function seedTeamReport(server: TestServer) {
    const title = uniqueName('Built')
    const [id = ''] = await seedReports(server, [{ title, source: TEAMS_SOURCE }])
    return { id, title }
}

async function openEditor(page: Page, id: string) {
    await login(page, { startAt: `${HUB}/${id}?edit=1` })
    await expect(builder(page)).toBeVisible()
}

async function startNew(page: Page) {
    await page.getByTestId('reports-hub-new').click()
    await page.getByTestId('reports-new-source-salesstub.sales').click()
    await expect(titleInput(page)).toBeFocused()
}

async function asCollaborator(browser: Browser, startAt: string) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await loginAs(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD, { startAt })
    return { page, close: () => context.close() }
}

for (const [size, viewport] of [
    ['a desktop', { width: 1280, height: 800 }],
    ['a tablet', { width: 768, height: 1024 }],
] as const) {
    test(`the keys of the builder on ${size}`, async ({ page }) => {
        await page.setViewportSize(viewport)
        await login(page, { startAt: HUB })
        // The key works when the button does: after the catalog of the sources arrives
        await expect(page.getByTestId('reports-hub-new')).toBeEnabled()
        await page.keyboard.press('n')
        await page.getByTestId('reports-new-source-salesstub.sales').click()
        await expect(titleInput(page)).toBeFocused()
        await titleInput(page).fill(uniqueName('Keys'))

        // A single letter is text while an input has the focus
        const leaveInput = () => builder(page).getByText('New report', { exact: true }).click()
        await leaveInput()
        await page.keyboard.press('c')
        await expect(picker(page)).toBeVisible()
        await picker(page).getByTestId('report-builder-pick-field-amount').click()
        await expect(columns(page)).toHaveCount(2)
        await leaveInput()
        await page.keyboard.press('f')
        await expect(columns(page)).toHaveCount(3)
        await page.getByTestId('report-builder-section-filter').click()
        await leaveInput()
        await page.keyboard.press('w')
        await expect(picker(page)).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(picker(page)).toBeHidden()
        await page.getByTestId('report-builder-section-group').click()
        await leaveInput()
        await page.keyboard.press('l')
        await expect(page.getByTestId('report-builder-group-0-remove')).toBeVisible()

        await page.keyboard.press('ControlOrMeta+s')
        await expect(builder(page)).toBeHidden()
        // the address is the subject: the saved report has an address of its own
        await expect(page).toHaveURL(/\/a\/reports\/[0-9A-HJKMNP-TV-Z]{26}(\?|$)/)
    })
}

test('a catalog that fails to load again keeps the draft', async ({ page, server }) => {
    const { id } = await seedTeamReport(server)
    let isDown = false
    let refused = 0
    await page.route(CATALOG, route => {
        if (!isDown) return route.fallback()
        refused++
        return route.fulfill({ status: 503, json: { message: 'down' } })
    })
    // The catalog is stale after 5 minutes: the clock of the page is put ahead
    await page.addInitScript(() => {
        const now = Date.now
        Date.now = () => now() + ((window as never as { ahead?: number }).ahead ?? 0)
    })
    await login(page, { startAt: `${HUB}/${id}?edit=1` })
    await titleInput(page).fill('My unsaved work')
    isDown = true
    // The first request and its two retries. The app waits between them, so the test waits for the third answer
    const thirdRefusal = page.waitForResponse(() => refused === 3)
    await page.evaluate(() => {
        ;(window as never as { ahead: number }).ahead = 6 * 60_000
        window.dispatchEvent(new Event('visibilitychange'))
    })
    await thirdRefusal
    expect(refused).toBe(3)
    await expect(titleInput(page)).toHaveValue('My unsaved work')
})

test('a person who loses the right to edit keeps the draft and saves a copy', async ({
    page,
    browser,
    server,
}) => {
    const { id, title } = await seedTeamReport(server)
    const collaborator = await server.signInAs(TEST_COLLABORATOR_EMAIL)
    const [share = ''] = await seedShares(server, [
        { report: id, role: 'editor', user: collaborator.id },
    ])
    const other = await asCollaborator(browser, `${HUB}/${id}?edit=1`)
    await titleInput(other.page).fill('My changes')

    await login(page, { startAt: HUB })
    await rowMenu(page, title).click()
    await hubAction(page, 'share').click()
    await page.getByTestId(`report-share-row-role-${share}`).click()
    await page.getByTestId(`report-share-row-role-${share}-viewer`).click()

    const lost = other.page.getByTestId('report-builder-lost')
    await expect(lost).toBeVisible()
    await expect(titleInput(other.page)).toHaveValue('My changes')
    await save(other.page).click()
    await expect(builder(other.page)).toBeVisible()
    await expect(titleInput(other.page)).toHaveValue('My changes')

    await page.getByTestId(`report-share-row-remove-${share}`).click()
    await expect(
        page.getByTestId('report-share-dialog').getByText(TEST_COLLABORATOR_NAME)
    ).toBeHidden()
    await expect(titleInput(other.page)).toHaveValue('My changes')

    await other.page.getByTestId('report-builder-save-as').click()
    await other.page.getByPlaceholder('Report title').press('Enter')
    await expect(builder(other.page)).toBeHidden()
    // the address is the subject: the copy is another report
    await expect(other.page).not.toHaveURL(new RegExp(id))
    await other.close()
})

test('Save on a report that another person deleted says so, and Save as keeps the draft', async ({
    page,
    browser,
    server,
}) => {
    const { id, title } = await seedTeamReport(server)
    const collaborator = await server.signInAs(TEST_COLLABORATOR_EMAIL)
    await seedShares(server, [{ report: id, role: 'editor', user: collaborator.id }])
    const other = await asCollaborator(browser, `${HUB}/${id}?edit=1`)
    await titleInput(other.page).fill('My changes')

    await login(page, { startAt: HUB })
    await rowMenu(page, title).click()
    await hubAction(page, 'delete').click()
    await page.getByTestId('reports-hub-delete-confirm').click()
    await expect(other.page.getByTestId('report-builder-lost')).toBeVisible()

    await save(other.page).click()
    await expect(
        other.page.getByText('This report was deleted, or you can no longer open it. Use Save as…')
    ).toBeVisible()
    await expect(titleInput(other.page)).toHaveValue('My changes')

    await other.page.getByTestId('report-builder-save-as').click()
    await other.page.getByPlaceholder('Report title').press('Enter')
    await expect(builder(other.page)).toBeHidden()
    // the address is the subject: Save as makes another report
    await expect(other.page).not.toHaveURL(new RegExp(id))
    await other.close()
})

test('Save opens the folded section that has an error', async ({ page }) => {
    await login(page, { startAt: HUB })
    await startNew(page)
    await addColumn(page, ['amount'])
    await titleInput(page).fill(uniqueName('Folded'))
    const group = page.getByTestId('report-builder-section-group')
    await group.click()
    await page.getByTestId('report-builder-group-add').click()
    await group.click()
    await page.getByTestId('report-builder-column-0-remove').click()

    await save(page).click()
    await expect(group).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByTestId('report-builder-errors')).toContainText('Choose a column')

    // From the preview of a phone too, and for the title
    await page.setViewportSize(PHONE)
    // The sheet takes the place of the drawer after the resize: a text typed before that goes with the drawer
    await expect(page.getByTestId('report-builder-mode-design')).toBeVisible()
    await titleInput(page).fill('')
    await page.getByTestId('report-builder-section-details').click()
    await page.getByTestId('report-builder-mode-preview').click()
    await save(page).click()
    await expect(page.getByTestId('report-builder-errors')).toContainText('Enter a title')
    await expect(titleInput(page)).toBeFocused()
})

test('a save asks when another person changed the report', async ({ page, context, server }) => {
    const { id } = await seedTeamReport(server)
    await openEditor(page, id)
    await titleInput(page).fill('Only the title')

    const change = async (field: string) => {
        const other = await context.newPage()
        // full load: a second tab of the context, which is signed in
        await other.goto(`${HUB}/${id}?edit=1`)
        await addColumn(other, [field])
        await save(other).click()
        await expect(builder(other)).toBeHidden()
        await other.close()
    }
    await change('region')

    const ask = page.getByTestId('report-changed-dialog')
    await save(page).click()
    await expect(ask).toContainText(
        'This report changed after you opened it. If you save, the parts that you changed replace theirs. The rest stays.'
    )
    await page.getByTestId('report-changed-cancel').click()
    await expect(ask).toBeHidden()
    await expect(titleInput(page)).toHaveValue('Only the title')

    // The user changed no column, so the columns of the other person stay
    await save(page).click()
    await page.getByTestId('report-changed-overwrite').click()
    await expect(builder(page)).toBeHidden()
    await expect(page.getByTestId('report-title')).toHaveText('Only the title')
    await page.getByTestId('report-edit-open').click()
    await expect(columns(page)).toHaveCount(2)

    await titleInput(page).fill('A copy of mine')
    await change('id')
    await save(page).click()
    await page.getByTestId('report-changed-copy').click()
    await page.getByPlaceholder('Report title').press('Enter')
    await expect(builder(page)).toBeHidden()
    // the address is the subject: the copy is another report
    await expect(page).not.toHaveURL(new RegExp(id))
})

// The server compares the version that the save carries, so no save writes over a change that the builder does not know
test('a save asks when the change of another person has not arrived, also after Overwrite', async ({
    page,
    context,
    server,
}) => {
    const { id } = await seedTeamReport(server)
    await holdLiveChanges(page)
    await openEditor(page, id)
    await addColumn(page, ['region'])

    const theirs = uniqueName('Theirs')
    const other = await context.newPage()
    // full load: a second tab of the context, which is signed in
    await other.goto(`${HUB}/${id}?edit=1`)
    await addColumn(other, ['id'])
    await save(other).click()
    await expect(builder(other)).toBeHidden()

    const ask = page.getByTestId('report-changed-dialog')
    await save(page).click()
    await expect(ask).toBeVisible()

    // Another change between the question and its answer
    await other.getByTestId('report-edit-open').click()
    await titleInput(other).fill(theirs)
    await save(other).click()
    await expect(builder(other)).toBeHidden()

    await page.getByTestId('report-changed-overwrite').click()
    await expect(ask).toBeVisible()
    await page.getByTestId('report-changed-overwrite').click()
    await expect(builder(page)).toBeHidden()
    // Read by the other page, which has each change. Only the changed part is written, so their title stays
    await expect(other.getByTestId('report-title')).toHaveText(theirs)
    await other.getByTestId('report-edit-open').click()
    await expect(columns(other)).toHaveCount(2)
    await expect(other.getByRole('button', { name: 'Remove Region' })).toBeVisible()
})

test('a second save keeps the title that another person gave', async ({
    page,
    context,
    server,
}) => {
    const { id } = await seedTeamReport(server)
    const writes = await writeGate(page)
    await openEditor(page, id)
    await addColumn(page, ['region'])

    const theirs = uniqueName('Theirs')
    const other = await context.newPage()
    // full load: a second tab of the context, which is signed in
    await other.goto(`${HUB}/${id}?edit=1`)
    await titleInput(other).fill(theirs)
    await save(other).click()
    await expect(builder(other)).toBeHidden()
    await other.close()

    await save(page).click()
    writes.hold()
    await page.getByTestId('report-changed-overwrite').click()
    await expect(page.getByTestId('report-builder-save-as')).toBeDisabled()
    await page.getByTestId('report-builder-description').fill('Typed during the save')
    writes.release()
    await expect(save(page)).toBeEnabled()
    await save(page).click()
    await expect(builder(page)).toBeHidden()
    await expect(page.getByTestId('report-title')).toHaveText(theirs)
})

for (const [size, viewport] of [
    ['a desktop', { width: 1280, height: 800 }],
    ['a phone', PHONE],
] as const) {
    test(`a letter does nothing behind an open list on ${size}`, async ({ page }) => {
        await login(page, { startAt: HUB })
        await startNew(page)
        await page.setViewportSize(viewport)

        await page.getByTestId('report-builder-add-column').click()
        await expect(picker(page)).toBeVisible()
        await picker(page).getByText('Amount', { exact: true }).press('f')
        await page.keyboard.press('Escape')
        await expect(picker(page)).toBeHidden()
        await expect(columns(page)).toHaveCount(1)

        await page.getByTestId('report-builder-section-group').click()
        await page.getByTestId('report-builder-sort-add-menu').click()
        await expect(page.getByRole('menu')).toBeVisible()
        await page.keyboard.press('f')
        await page.keyboard.press('l')
        await page.keyboard.press('Escape')
        await expect(page.getByRole('menu')).toBeHidden()
        await expect(columns(page)).toHaveCount(1)
        await expect(page.getByTestId('report-builder-group-0-remove')).toHaveCount(0)
    })
}

test('a new report that is left while its save runs asks first', async ({ page }) => {
    const writes = await writeGate(page)
    await login(page, { startAt: HUB })
    await startNew(page)
    await titleInput(page).fill(uniqueName('Left'))
    writes.hold()
    await save(page).click()
    await page.goBack()
    await expect(page.getByText('Discard changes?')).toBeVisible()
})

test('what the user does while a save runs is not lost', async ({ page, server }) => {
    const { id } = await seedTeamReport(server)
    const writes = await writeGate(page)
    await openEditor(page, id)
    await titleInput(page).fill('First text')
    writes.hold()
    await save(page).click()
    await expect(page.getByTestId('report-builder-save-as')).toBeDisabled()
    await titleInput(page).fill('Typed during the save')
    await page.getByTestId('report-builder-close').click()
    await expect(page.getByText('Discard changes?')).toBeVisible()
    await page.getByText('Keep editing', { exact: true }).click()
    writes.release()
    // The save is done, and the text that it did not have stays in the builder
    await expect(save(page)).toBeEnabled()
    await expect(titleInput(page)).toHaveValue('Typed during the save')
    await save(page).click()
    await expect(builder(page)).toBeHidden()
    await expect(page.getByTestId('report-title')).toHaveText('Typed during the save')
})
