// The audit log of the settings. What the server writes in it is in packages/core/server/org-audit.test.ts, and the lists of
// the filters are in packages/core/server/internal/org/audit-facets.test.ts.
//
// Some setups are raw writes of the owner, because the test is about the log and not about them: more than 50 labels are too
// many for the form, no screen of core stores a setting with a secret, a program writes with an API token, and an access of a
// person who is deleted.
import { randomUUID } from 'node:crypto'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import type { Locator, Page } from '@playwright/test'
import { changeAnswers } from './changed-answers'
import { deleteUser, impersonate, inviteAsOwner, newUserId, ownerOf } from './harness/accounts'
import { expect, type TestServer, test } from './harness/test'
import {
    login,
    loginAs,
    openSettings,
    openSettingsItem,
    PHONE,
    settingsLink,
    TEST_USER_NAME,
    TEST_USER_PASSWORD,
} from './helpers'
import { serverSwitch } from './server-switch'

// A server of its own: these tests make more than 1000 shared labels, and each user of the server sees them
test.use({ seedEnv: 'test-audit' })

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const search = (page: Page) => page.getByRole('textbox', { name: 'Search the changes' })
// The list can draw its rows in another order than the one on the screen, so a test finds a row by its text
const rows = (page: Page) => page.getByTestId('audit-row')
const rowWith = (page: Page, text: string) => rows(page).filter({ hasText: text })
const events = (page: Page) => page.getByTestId('auth-event')

async function topOf(row: Locator) {
    const box = await row.boundingBox()
    if (box === null) throw new Error('not on the screen')
    return box.y
}

async function openAuditLog(page: Page) {
    await openSettingsItem(page, 'Audit log')
    await expect(search(page)).toBeVisible()
}

async function makeLabel(page: Page, name: string) {
    await openSettingsItem(page, 'Labels')
    await button(page, 'New label').click()
    await page.getByRole('textbox', { name: 'Name' }).fill(name)
    await page.getByRole('switch', { name: 'For everybody' }).click()
    await button(page, 'Save').click()
    await expect(page.getByTestId(`label-row-${name}`)).toBeVisible()
}

async function renameLabel(page: Page, before: string, after: string) {
    await button(page, `Edit label ${before}`).click()
    await page.getByRole('textbox', { name: 'Name' }).fill(after)
    await button(page, 'Save').click()
    await expect(page.getByTestId(`label-row-${after}`)).toBeVisible()
}

/** A request to the data API of the server, as the seeded owner. */
// raw write: for many rows, and for rows that no screen of core makes. "Raw writes of a signed-in user" in
// docs/v1/test-harness.md names each setup
async function askAsOwner(server: TestServer, path: string, body: unknown) {
    const auth = await ownerOf(server)
    const response = await auth.fetch(`/api/ferrobase/v1/records/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify(body),
    })
    const text = await response.text()
    expect(response.status, text).toBe(200)
    return text
}

const insertAsOwner = (server: TestServer, collection: string, records: object[]) =>
    askAsOwner(server, 'write', {
        ops: records.map(row => ({ op: 'insert', collection, row: { id: newUserId(), ...row } })),
    })

/** As a script does with an API token of the seeded owner. */
// raw write: the log names a write of a program, and no screen writes with an API token
async function insertWithToken(server: TestServer, collection: string, records: object[]) {
    const auth = await ownerOf(server)
    await auth.reauth({ password: TEST_USER_PASSWORD })
    const { token } = await auth.createApiToken({
        name: 'Script',
        scopes: ['read', 'write'],
        expiresInDays: 1,
    })
    const response = await fetch(`${server.url}/api/ferrobase/v1/records/write`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': randomUUID(),
        },
        body: JSON.stringify({
            ops: records.map(row => ({
                op: 'insert',
                collection,
                row: { id: newUserId(), ...row },
            })),
        }),
    })
    expect(response.status, await response.text()).toBe(200)
}

const sharedLabel = (name: string) => ({ name, color: 'red', scope: 'shared', user: null })

const manyLabels = (name: string, length: number) =>
    Array.from({ length }, (_, index) => sharedLabel(`${name} ${index}`))

/**
 * 50 labels in each write: the hooks of one write have 100 ms, and 100 labels can take all of it on a slow runner. A
 * test that needs one time for all its entries makes its write itself.
 */
async function insertLabels(server: TestServer, name: string, length: number) {
    const labels = manyLabels(name, length)
    for (let at = 0; at < labels.length; at += 50) {
        await insertAsOwner(server, 'core/labels', labels.slice(at, at + 50))
    }
}

/** No part of the page is wider than the screen. A row hides what is too wide for it, so each row counts too. */
const expectNoSidewaysScroll = (page: Page) =>
    expect
        .poll(() =>
            page
                .getByTestId(/^(audit-list|audit-row|auth-events|auth-event)$/)
                .evaluateAll(boxes =>
                    Math.max(...boxes.map(box => box.scrollWidth - box.clientWidth))
                )
        )
        .toBeLessThanOrEqual(0)

/** Loads pages until the list has as many entries as it can have. Gives the button for the older ones. */
async function loadUntilFull(page: Page) {
    const older = page.getByTestId('audit-show-older')
    await expect(async () => {
        if (await older.isHidden()) {
            await page.getByTestId('audit-load-more').click({ timeout: 1_000 })
        }
        await expect(older).toBeVisible({ timeout: 250 })
        // Each page is one try, and the default waits a second between two
    }).toPass({ intervals: [50] })
    return older
}

for (const { layout, viewport } of [
    { layout: 'wide', viewport: null },
    { layout: 'phone', viewport: PHONE },
]) {
    test(`the log shows a new label and its new name (${layout})`, async ({ page }) => {
        // Both layouts can run on one server
        const [before, after] = [`Audit me ${layout}`, `Audited ${layout}`]
        if (viewport !== null) await page.setViewportSize(viewport)
        await login(page)
        // The search leaves this one out, so two rows show only after it. It starts some time after the last letter, and
        // then puts new rows in the place of the old ones, which would end a press.
        await makeLabel(page, `Left out ${layout}`)
        await makeLabel(page, before)
        await renameLabel(page, before, after)
        await openAuditLog(page)

        await search(page).fill(`udit ${layout}`)
        const [renamed, created] = [rowWith(page, 'Updated'), rowWith(page, 'Created')]
        await expect(rows(page)).toHaveCount(2)
        expect(await topOf(renamed)).toBeLessThan(await topOf(created))
        await expect(renamed).toContainText('Labels')
        await expect(renamed).toContainText(after)
        await expect(renamed).toContainText(TEST_USER_NAME)
        await expect(created).toContainText(before)

        await renamed.getByRole('button').click()
        const details = renamed.getByTestId('audit-details')
        await expect(details).toContainText(`Old: ${before}`)
        await expect(details).toContainText(`New: ${after}`)
        await expectNoSidewaysScroll(page)
        await renamed.getByRole('button').click()
        await expect(details).toHaveCount(0)

        await page.getByTestId('audit-verb').click()
        await page.getByTestId('audit-verb-created').click()
        await expect(rows(page)).toHaveCount(1)
        await expect(rows(page)).toContainText(before)

        // With no search, the log of the worker has the entries of the other tests too
        await search(page).fill('')
        await page.getByTestId('audit-type').click()
        await page.getByTestId('audit-type-core/labels').click()
        await expect(rows(page).filter({ hasText: before })).toHaveCount(1)
        await expect(rows(page).filter({ hasText: after })).toHaveCount(0)
        await expectNoSidewaysScroll(page)
    })

    test(`the sign-in events show the sign-in of this page (${layout})`, async ({
        page,
        newMember,
    }) => {
        if (viewport !== null) await page.setViewportSize(viewport)
        const { email, password } = await newMember('admin')
        await loginAs(page, email, password)
        await openAuditLog(page)
        await page.getByTestId('audit-tab-sign-ins').click()
        const own = events(page).filter({ hasText: 'Signed in' }).filter({ hasText: 'New User' })
        await expect(own.first()).toContainText('Chrome on')
        await expect(own.first()).toContainText('Network 198.')
        // An admin sees the events of the owner too, who does not manage the server
        await expect(page.getByText('also of other owners and admins')).toBeVisible()
        const signIns = events(page).filter({ hasText: 'Signed in' })
        await expect(signIns.filter({ hasText: TEST_USER_NAME }).first()).toBeVisible()
        await expectNoSidewaysScroll(page)
    })
}

test('a word that is too short does not search, and the field says it', async ({ page }) => {
    await login(page)
    await openAuditLog(page)
    await expect(search(page)).toHaveAttribute('placeholder', 'Search, 3 characters or more')
    await search(page).fill('ab')
    await expect(page.getByText('The search starts with a word of 3 characters.')).toBeVisible()
    await search(page).fill('zzz nothing has this name')
    await expect(page.getByText('No changes match.')).toBeVisible()
    await expect(page.getByText('The search starts with a word of 3 characters.')).toHaveCount(0)
})

test('the log loads more entries, and an earlier day filters it', async ({ page, server }) => {
    await insertLabels(server, 'Many', 51)
    await login(page)
    await openAuditLog(page)
    await page.getByTestId('audit-type').click()
    await page.getByTestId('audit-type-core/labels').click()
    const more = page.getByTestId('audit-load-more')
    await expect(rows(page).first()).toBeVisible()
    await page.getByTestId('audit-list').hover()
    await expect(async () => {
        await page.mouse.wheel(0, 2_000)
        await expect(more).toBeInViewport({ timeout: 250 })
    }).toPass()
    // The list draws only the rows near the screen, so its height tells how many it has
    const height = () => page.getByTestId('audit-list').evaluate(list => list.scrollHeight)
    const before = await height()
    await more.click()
    await expect.poll(height).toBeGreaterThan(before)

    await page.getByTestId('audit-list').evaluate(list => list.scrollTo(0, 0))
    await page.getByTestId('audit-date').click()
    await button(page, 'Previous month').click()
    // Each month has this day, and the server of the worker is younger
    const fifteenth = page.getByRole('button', { name: /^\w+day, \w+ 15, \d{4}$/ })
    await fifteenth.click()
    await expect(page.getByTestId('audit-date')).toContainText('Until')
    await expect(page.getByText('No changes match.')).toBeVisible()
    await page.getByTestId('audit-date').click()
    await expect(fifteenth).toHaveAttribute('aria-pressed', 'true')
    await button(page, 'All dates').click()
    await expect(rows(page).first()).toBeVisible()
})

test('a screen reader reads a day of the calendar, today and the selected one', async ({
    page,
}) => {
    await login(page)
    await openAuditLog(page)
    await page.getByTestId('audit-date').click()
    // The config gives no locale, so the browser reads in en-US
    const today = new Date().toLocaleDateString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    })
    // With no filter, today is the selected day too
    const day = page.getByRole('button', { name: today, exact: true, pressed: true })
    await expect(day).toHaveAttribute('aria-current', 'date')
    await expect(page.locator('[aria-current="date"]')).toHaveCount(1)
})

test('a search that finds too many entries goes on with older ones', async ({ page, server }) => {
    await insertAsOwner(server, 'core/labels', [sharedLabel('Crowd before')])
    // One write gives all its entries the same time
    for (const _ of [1, 2]) await insertAsOwner(server, 'core/labels', manyLabels('Crowd', 150))
    await login(page)
    await openAuditLog(page)
    await search(page).fill('crowd')
    const older = await loadUntilFull(page)
    // The limit is 200, and the server adds the entries with the time of the last one. One of them waits for the next list
    await expect(page.getByText('The list shows 299 changes at most.')).toBeVisible()
    await older.click()
    // The time too, because the list does not go to the end of the day
    await expect(page.getByTestId('audit-date')).toContainText(/Until .*\d:\d\d/)
    await expect(rows(page)).toHaveCount(2)
    await expect(rows(page).first()).toContainText(/Crowd 0(?!\d)/)
    await expect(rows(page).last()).toContainText('Crowd before')
    await expect(older).toHaveCount(0)
})

test('a search that shows all it finds is not full, also with 200 entries and new ones', async ({
    page,
    server,
}) => {
    for (const part of [0, 1]) await insertLabels(server, `Exact${part}`, 100)
    await insertAsOwner(server, 'core/labels', [sharedLabel('Another word')])
    await login(page)
    await openAuditLog(page)
    await expect(rowWith(page, 'Another word')).toBeVisible()
    await search(page).fill('exact')
    // The list of the search, and not the one before it
    await expect(rowWith(page, 'Another word')).toHaveCount(0)
    await expect(rowWith(page, 'Exact1').first()).toBeVisible()
    await insertAsOwner(server, 'core/labels', [sharedLabel('Exact new')])
    await page.getByTestId('audit-show-new').click()
    await expect(rowWith(page, 'Exact new')).toBeVisible()

    await page.getByTestId('audit-list').hover()
    await expect(async () => {
        await page.mouse.wheel(0, 3_000)
        const more = page.getByTestId('audit-load-more')
        if (await more.isVisible()) await more.click({ timeout: 1_000 })
        await expect(page.getByText('Exact0 0', { exact: true })).toBeVisible({ timeout: 250 })
    }).toPass({ intervals: [50] })
    await expect(page.getByTestId('audit-load-more')).toHaveCount(0)
    await expect(page.getByTestId('audit-show-older')).toHaveCount(0)
})

test('a search with one entry too many is full after the last press that adds entries', async ({
    page,
    server,
}) => {
    await insertAsOwner(server, 'core/labels', [sharedLabel('Edge first')])
    for (const part of [0, 1]) await insertLabels(server, `Edge${part}`, 100)
    await insertAsOwner(server, 'core/labels', [sharedLabel('Another word')])
    await login(page)
    await openAuditLog(page)
    await expect(rowWith(page, 'Another word')).toBeVisible()
    await search(page).fill('edge')
    // The list of the search, and not the one before it
    await expect(rowWith(page, 'Another word')).toHaveCount(0)
    await expect(rowWith(page, 'Edge1').first()).toBeVisible()
    // 50 at the start, and 50 more each time. A press while a page loads does nothing, so each one waits for its rows:
    // the list draws only the rows near the screen, and its height tells how many it has
    const height = () => page.getByTestId('audit-list').evaluate(list => list.scrollHeight)
    for (const _ of [100, 150, 200]) {
        const before = await height()
        await page.getByTestId('audit-load-more').click()
        await expect.poll(height).toBeGreaterThan(before + 1_000)
    }
    await expect(page.getByText('The list shows 200 changes at most.')).toBeVisible()
    await page.getByTestId('audit-show-older').click()
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page)).toContainText('Edge first')
})

/** Finds `word`, and then takes the server away from the page while `during` runs. */
async function searchAcrossCut(
    page: Page,
    server: TestServer,
    { word, before, during }: { word: string; before: () => Promise<void>; during: object[][] }
) {
    await insertAsOwner(server, 'core/labels', [sharedLabel('Something else')])
    const down = await serverSwitch(page)
    await login(page)
    await openAuditLog(page)
    await expect(rowWith(page, 'Something else')).toBeVisible()
    await search(page).fill(word)
    // The list of the search, and not the one before it
    await expect(rowWith(page, 'Something else')).toHaveCount(0)
    await before()
    await down.start()
    for (const labels of during) await insertAsOwner(server, 'core/labels', labels)
    await down.stop()
}

test('a search that loses old entries at a new connection gives the way to them', async ({
    page,
    server,
}) => {
    await insertAsOwner(server, 'core/labels', [sharedLabel('Gap first')])
    // Each `Gap` write stays whole: the counts below are for entries that have the time of their write
    await insertAsOwner(server, 'core/labels', manyLabels('Gap', 60))
    await searchAcrossCut(page, server, {
        word: 'gap',
        before: async () => {
            await expect(rowWith(page, 'Gap 59')).toBeVisible()
            await page.getByTestId('audit-load-more').click()
            await expect(page.getByTestId('audit-load-more')).toHaveCount(0)
            await expect(page.getByTestId('audit-show-older')).toHaveCount(0)
        },
        during: [manyLabels('Gap new1', 75), manyLabels('Gap new2', 75)],
    })
    // The server gives the 201 newest and all of the same write, so only the first entry is left out
    const older = page.getByTestId('audit-show-older')
    await expect(older).toBeVisible()
    await expect(page.getByText('The list shows 59 changes at most.')).toBeVisible()
    await older.click()
    await expect(rows(page)).toHaveCount(2)
    await expect(rows(page).last()).toContainText('Gap first')
})

test('a search that loses all its entries at a new connection shows the new ones', async ({
    page,
    server,
}) => {
    await insertAsOwner(server, 'core/labels', [sharedLabel('Flood first')])
    await searchAcrossCut(page, server, {
        word: 'flood',
        before: () => expect(rowWith(page, 'Flood first')).toBeVisible(),
        during: [1, 2, 3].flatMap(part => {
            const labels = manyLabels(`Flood new${part}`, 100)
            return [labels.slice(0, 50), labels.slice(50)]
        }),
    })
    await expect(rowWith(page, 'Flood new3').first()).toBeVisible()
    await expect(page.getByText('No changes match.')).toHaveCount(0)
})

test('a full log goes on in the middle of one write', async ({ page, server }) => {
    await insertAsOwner(server, 'core/labels', [sharedLabel('Mass before')])
    // The list has 950 entries at most, so it ends in the first of these writes
    // The first stays whole: the list ends in it, and its entries need one time
    await insertAsOwner(server, 'core/labels', manyLabels('Mass0', 200))
    for (const part of [1, 2, 3, 4]) await insertLabels(server, `Mass${part}`, 200)
    await login(page)
    await openAuditLog(page)
    await page.getByTestId('audit-type').click()
    await page.getByTestId('audit-type-core/labels').click()
    await expect(rowWith(page, 'Mass4').first()).toBeVisible()
    const older = await loadUntilFull(page)
    await expect(page.getByText('The list shows 950 changes at most.')).toBeVisible()
    await older.click()
    // The other 50 of that write, with none of the 150 that the list had, and then the entry before it
    await expect(rows(page).first()).toContainText(/Mass0 49(?!\d)/)
    await page.getByTestId('audit-list').hover()
    await expect(async () => {
        await page.mouse.wheel(0, 2_000)
        const more = page.getByTestId('audit-load-more')
        if (await more.isVisible()) await more.click({ timeout: 1_000 })
        await expect(rowWith(page, 'Mass before')).toBeVisible({ timeout: 250 })
    }).toPass()
})

test('a search while a person types does not pass a limit of the server', async ({
    page,
    server,
}) => {
    await insertAsOwner(server, 'core/labels', [sharedLabel('Quarterly invoices')])
    const refusals: string[] = []
    page.on('websocket', socket =>
        socket.on('framereceived', ({ payload }) => {
            if (JSON.parse(String(payload)).t === 'error') refusals.push(String(payload))
        })
    )
    await login(page)
    await openAuditLog(page)
    await expect(rows(page).first()).toBeVisible()
    // Longer than the wait before a search, so each key starts one
    await search(page).pressSequentially('quarterly invoices', { delay: 300 })
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page)).toContainText('Quarterly invoices')
    expect(refusals).toEqual([])
})

test('a next page that does not load says it, and loads after "Try again"', async ({
    page,
    server,
}) => {
    await insertLabels(server, 'Pages', 60)
    let isRefusing = false
    await changeAnswers(page, {
        refuse: request =>
            isRefusing && request.collection === 'core/audit_logs' ? 'too_many_rows' : undefined,
    })
    await login(page)
    await openAuditLog(page)
    await expect(rows(page).first()).toBeVisible()
    await page.getByTestId('audit-list').hover()
    const more = page.getByTestId('audit-load-more')
    await expect(async () => {
        await page.mouse.wheel(0, 3_000)
        await expect(more).toBeInViewport({ timeout: 250 })
    }).toPass()
    const height = () => page.getByTestId('audit-list').evaluate(list => list.scrollHeight)
    const before = await height()
    isRefusing = true
    await more.click()
    const failure = page.getByTestId('audit-more-failure')
    await expect(failure).toContainText('More changes did not load.')
    isRefusing = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(failure).toHaveCount(0)
    await expect.poll(height).toBeGreaterThan(before + 200)
})

test('an entry names an access in words, a deleted person, and an API token', async ({
    page,
    server,
}) => {
    // A person who did not accept the invite has no name, and a delete takes the email
    const { id, email } = await inviteAsOwner(server, 'member')
    const access = newUserId()
    const row = { id: access, user: id, pkg: 'notestub', access: 'none' }
    await insertAsOwner(server, 'core/org_pkg_access', [row])
    await askAsOwner(server, 'write', {
        ops: [{ op: 'delete', collection: 'core/org_pkg_access', id: access }],
    })
    await deleteUser(server, email)
    await insertWithToken(server, 'core/labels', [sharedLabel('By a script')])

    await login(page)
    await openAuditLog(page)
    await page.getByTestId('audit-type').click()
    await page.getByTestId('audit-type-core/org_pkg_access').click()
    await expect(page.getByTestId('audit-type')).toContainText('Access to an app')
    const removed = rowWith(page, 'notestub').filter({ hasText: 'Deleted' })
    await expect(removed).toContainText('Access to an app')
    await removed.getByRole('button').click()
    await expect(removed.getByTestId('audit-details')).toContainText('Deleted person')

    await page.getByTestId('audit-type').click()
    await page.getByTestId('audit-type-all').click()
    await search(page).fill('by a script')
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page)).toContainText('with an API token')
})

test('a change of another manager waits, and moves no row until the person asks for it', async ({
    page,
    browser,
    newMember,
}) => {
    await login(page)
    await makeLabel(page, 'Read this one')
    await openAuditLog(page)
    await search(page).fill('this one')
    await expect(rows(page)).toHaveCount(1)
    // Before its text: a screen reader can miss a region that comes with the text
    await expect(page.getByTestId('audit-news')).toHaveAttribute('aria-live', 'polite')
    await rows(page).getByRole('button').click()
    const place = await rows(page).boundingBox()

    const { email, password } = await newMember('admin')
    const context = await browser.newContext()
    const other = await context.newPage()
    await loginAs(other, email, password)
    await makeLabel(other, 'And this one too')

    await expect(page.getByTestId('audit-show-new')).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    expect(await rows(page).boundingBox()).toEqual(place)
    await page.getByTestId('audit-show-new').click()
    await expect(rows(page)).toHaveCount(2)
    // The button is gone, and the browser would start again at the top of the page
    await expect(page.getByRole('group', { name: 'Changes', exact: true })).toBeFocused()
    const [added, read] = [rowWith(page, 'And this one too'), rowWith(page, 'Read this one')]
    await expect(added).toContainText('New User')
    expect(await topOf(added)).toBeLessThan(await topOf(read))
    // The row that was open stays open
    await expect(read.getByTestId('audit-details')).toBeVisible()
    await expect(page.getByTestId('audit-show-new')).toHaveCount(0)
    await context.close()
})

test('a secret shows as hidden, and the server gives it to nobody', async ({ page, server }) => {
    const secret = `value-${randomUUID()}`
    await insertAsOwner(server, 'core/settings', [
        { app: 'widgets', name: 'smtp_password', value: secret },
    ])
    const stored = JSON.parse(
        await askAsOwner(server, 'query', {
            collection: 'core/settings',
            where: { app: { _eq: 'widgets' }, name: { _eq: 'smtp_password' } },
        })
    )
    const { id } = stored.records[0]
    await askAsOwner(server, 'write', {
        ops: [{ op: 'update', collection: 'core/settings', id, set: { value: `${secret}-2` } }],
    })
    const log = await askAsOwner(server, 'query', {
        collection: 'core/audit_logs',
        where: { resource_id: { _eq: id } },
    })
    expect(JSON.parse(log).records).toHaveLength(2)
    expect(log).not.toContain(secret)

    await login(page)
    await openAuditLog(page)
    await search(page).fill('smtp_password')
    await expect(rows(page)).toHaveCount(2)
    const changed = rowWith(page, 'Updated')
    await changed.getByRole('button').click()
    await expect(changed.getByTestId('audit-details')).toContainText('Hidden')
    await expect(changed).not.toContainText('Empty')
})

test('after a refusal, the list and a search load again', async ({ page, server }) => {
    await insertAsOwner(server, 'core/labels', [sharedLabel('Second try')])
    let isRefusing = true
    await changeAnswers(page, {
        refuse: request =>
            isRefusing && request.collection === 'core/audit_logs' ? 'too_many_rows' : undefined,
    })
    await login(page)
    await openAuditLog(page)
    const failure = page.getByTestId('audit-failure')
    await expect(failure).toContainText('The changes did not load.')
    isRefusing = false
    await button(page, 'Try again').click()
    await expect(rowWith(page, 'Second try')).toBeVisible()

    isRefusing = true
    await search(page).fill('second')
    await expect(failure).toContainText('Use a longer word or an earlier day.')
    isRefusing = false
    await button(page, 'Try again').click()
    await expect(rowWith(page, 'Second try')).toBeVisible()
    await expect(search(page)).toHaveValue('second')
})

test('a deleted person keeps the name in the log', async ({ page, server, newMember }) => {
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password)
    await makeLabel(page, 'Left behind')
    await deleteUser(server, email)
    await page.context().clearCookies()
    await page.evaluate(() => localStorage.clear())
    await login(page)
    await openAuditLog(page)
    await search(page).fill('Left behind')
    await expect(rowWith(page, 'Left behind')).toContainText('New User')
})

test('a member and a guest have no link, and the address gives a text', async ({
    browser,
    newMember,
    server,
}) => {
    for (const role of ['member', 'guest'] as const) {
        const { email, password } = await newMember(role)
        // No screen asks for them, so the server is asked: it gives no event of another person
        const auth = createAuth({
            url: server.url,
            storage: memoryStorage(),
            plainStorage: memoryStorage(),
        })
        await auth.signIn(email, password)
        await expect(auth.admin.events()).rejects.toMatchObject({ code: 'forbidden' })
        const context = await browser.newContext()
        const page = await context.newPage()
        await loginAs(page, email, password)
        await openSettings(page)
        await expect(
            settingsLink(page, 'Labels').or(settingsLink(page, 'Profile')).first()
        ).toBeVisible()
        await expect(settingsLink(page, 'Audit log')).toHaveCount(0)
        // full load: the person typed the address, because the app has no link to it
        await page.goto('/a/settings/audit-log')
        await expect(page.getByText('Only an owner or admin can change this.')).toBeVisible()
        await expect(search(page)).toHaveCount(0)
        await context.close()
    }
})

test('a person who manages the server sees the work as another person', async ({
    page,
    startSecondServer,
}) => {
    const second = await startSecondServer()
    const { users } = await (await ownerOf(second)).admin.users({ limit: 100 })
    const member = users.find(({ email }) => email === 'collaborator@tinycld.org')
    if (member === undefined) throw new Error('the seed has no collaborator')
    await impersonate(second, member.id)
    await loginAs(page, 'admin@tinycld.org', 'AdminPass1234!', { startAt: second.url })
    await openAuditLog(page)
    await page.getByTestId('audit-tab-sign-ins').click()
    await expect(page.getByText('you see the events of each account')).toBeVisible()
    const started = events(page).filter({
        hasText: 'An administrator started to work as this person',
    })
    await expect(started).toContainText('Collaborator Tester')
    await expect(started).toContainText('By ')
})
