// The audit log of the settings. What the server writes in it is in packages/core/server/org-audit.test.ts, and the lists of
// the filters are in packages/core/server/internal/org/audit-facets.test.ts.
//
// Two setups are raw writes of the owner, because the test is about the log and not about them: 51 labels are too many for
// the form, and no screen of core stores a setting with a secret.
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { changeAnswers } from './changed-answers'
import { deleteUser, impersonate, newUserId, ownerOf } from './harness/accounts'
import { expect, type TestServer, test } from './harness/test'
import {
    login,
    loginAs,
    openSettings,
    openSettingsItem,
    PHONE,
    settingsLink,
    TEST_USER_NAME,
} from './helpers'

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

const sharedLabel = (name: string) => ({ name, color: 'red', scope: 'shared', user: null })

/** No part of the page is wider than the screen. */
const expectNoSidewaysScroll = (page: Page) =>
    expect
        .poll(() =>
            page
                .getByTestId('audit-list')
                .or(page.getByTestId('auth-events'))
                .evaluate(list => list.scrollWidth - list.clientWidth)
        )
        .toBeLessThanOrEqual(0)

for (const { layout, viewport } of [
    { layout: 'wide', viewport: null },
    { layout: 'phone', viewport: PHONE },
]) {
    test(`the log shows a new label and its new name (${layout})`, async ({ page }) => {
        // Both layouts can run on one server
        const [before, after] = [`Audit me ${layout}`, `Audited ${layout}`]
        if (viewport !== null) await page.setViewportSize(viewport)
        await login(page)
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

        // With no search, the log of the worker has the entries of the other specs too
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
        // An admin may not change the account of the owner
        await expect(
            page.getByText('The events of other owners and admins do not show')
        ).toBeVisible()
        const signIns = events(page).filter({ hasText: 'Signed in' })
        await expect(signIns.filter({ hasText: TEST_USER_NAME })).toHaveCount(0)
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
    await insertAsOwner(
        server,
        'core/labels',
        Array.from({ length: 51 }, (_, index) => sharedLabel(`Many ${index}`))
    )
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
    await page.getByRole('button', { name: /-15$/ }).click()
    await expect(page.getByTestId('audit-date')).toContainText('Until')
    await expect(page.getByText('No changes match.')).toBeVisible()
    await page.getByTestId('audit-date').click()
    await button(page, 'All dates').click()
    await expect(rows(page).first()).toBeVisible()
})

test('a search that finds too many entries goes on with older ones', async ({ page, server }) => {
    // Two writes, so that the older entries have an earlier time. Together one more than the search gives
    for (const count of [101, 100]) {
        const labels = Array.from({ length: count }, (_, index) => sharedLabel(`Crowd ${index}`))
        await insertAsOwner(server, 'core/labels', labels)
    }
    await login(page)
    await openAuditLog(page)
    await search(page).fill('crowd')
    const more = page.getByTestId('audit-load-more')
    const older = page.getByTestId('audit-show-older')
    await expect(async () => {
        if (await older.isHidden()) await more.click({ timeout: 1_000 })
        await expect(older).toBeVisible({ timeout: 250 })
    }).toPass()
    await expect(page.getByText('The list shows 200 changes at most.')).toBeVisible()
    await older.click()
    await expect(page.getByTestId('audit-date')).toContainText('Until')
    await expect(older).toHaveCount(0)
    await expect(more).toBeVisible()
    await expect(rowWith(page, 'Crowd').first()).toBeVisible()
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
            where: { app: { _eq: 'widgets' } },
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
    await expect(failure).toContainText('The changes did not load.')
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
}) => {
    for (const role of ['member', 'guest'] as const) {
        const { email, password } = await newMember(role)
        const context = await browser.newContext()
        const page = await context.newPage()
        await loginAs(page, email, password)
        await openSettings(page)
        await expect(
            settingsLink(page, 'Labels').or(settingsLink(page, 'Profile')).first()
        ).toBeVisible()
        await expect(settingsLink(page, 'Audit log')).toHaveCount(0)
        // The person typed the address: the app has no link to it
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
