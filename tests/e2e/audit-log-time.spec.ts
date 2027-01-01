// How long the audit log keeps a change. That the server deletes older entries, and whom it refuses, is in
// packages/core/server/internal/org/old-audit.test.ts.
//
// The tests that change the time have a server of their own: the specs of a worker share one, and its audit log.
//
// Two setups are raw writes of the owner: another owner who sets the time while a question is open, and the row that the
// test of a value that is not valid needs, whose subject is what the screen shows.
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { changeAnswers } from './changed-answers'
import { newUserId, ownerOf } from './harness/accounts'
import { expect, type TestServer, test } from './harness/test'
import {
    login,
    loginAs,
    openSettingsItem,
    PHONE,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
} from './helpers'

const KEEPS = (time: string) => `The log keeps changes for ${time}.`
const KEEPS_ALL = 'The log keeps all changes.'
const NOT_VALID = 'The stored time is not valid, so the log deletes nothing.'

const line = (page: Page) => page.getByTestId('audit-time-line')
const change = (page: Page) => page.getByTestId('audit-time')
const question = (page: Page) =>
    page.getByRole('dialog', { name: 'Keep changes for a shorter time' })
const olderThan = (time: string) =>
    `Within a day, the app deletes the changes that are older than ${time}. You cannot get them back.`

async function openAuditLog(page: Page) {
    await openSettingsItem(page, 'Audit log')
    await expect(page.getByRole('textbox', { name: 'Search the changes' })).toBeVisible()
}

async function openOwnLog(page: Page, server: TestServer) {
    await loginAs(page, TEST_USER_EMAIL, TEST_USER_PASSWORD, { startAt: server.url })
    await openAuditLog(page)
}

async function choose(page: Page, time: 90 | 365 | 1095 | 'never') {
    await change(page).click()
    await page.getByTestId(`audit-time-${time}`).click()
}

/** A request to the data API of the server, as the seeded owner. */
async function askAsOwner(server: TestServer, path: 'query' | 'write', body: unknown) {
    const auth = await ownerOf(server)
    // raw write: only the two setups that the head of this file names. A query with this function reads only
    const response = await auth.fetch(`/api/ferrobase/v1/records/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify(body),
    })
    const text = await response.text()
    expect(response.status, text).toBe(200)
    return JSON.parse(text)
}

async function storedRow(server: TestServer): Promise<{ id: string; value: unknown } | undefined> {
    const { records } = await askAsOwner(server, 'query', {
        collection: 'core/settings',
        where: { app: { _eq: 'core' }, name: { _eq: 'audit_log_days' } },
    })
    return records[0]
}

/** The line changes before the server has the value, so a reload has to wait for it. */
async function expectSaved(page: Page, server: TestServer, value: number, time: string) {
    await expect.poll(async () => (await storedRow(server))?.value).toBe(value)
    await page.reload()
    await expect(line(page)).toHaveText(KEEPS(time))
}

const makeRow = (server: TestServer, value: number) =>
    askAsOwner(server, 'write', {
        ops: [
            {
                op: 'insert',
                collection: 'core/settings',
                row: { id: newUserId(), app: 'core', name: 'audit_log_days', value },
            },
        ],
    })

/** Changes the value of the row of the time in each answer, to one that no client and no hook can store. */
function spoiled(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(spoiled)
    if (typeof value !== 'object' || value === null) return value
    const entries = Object.entries(value).map(([key, inner]) => [key, spoiled(inner)])
    const copy = Object.fromEntries(entries)
    return copy.name === 'audit_log_days' && 'value' in copy ? { ...copy, value: 7 } : copy
}

test('an owner sets the time, and a shorter one asks first', async ({
    page,
    startSecondServer,
}) => {
    const second = await startSecondServer()
    await openOwnLog(page, second)
    await expect(line(page)).toHaveText(KEEPS('90 days'))

    await choose(page, 365)
    await expect(line(page)).toHaveText(KEEPS('1 year'))
    await expect(change(page)).toBeFocused()
    await expect(question(page)).toHaveCount(0)

    await choose(page, 90)
    await expect(question(page)).toContainText(olderThan('90 days'))
    await question(page).getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(question(page)).toHaveCount(0)
    await expect(change(page)).toBeFocused()
    await expect(line(page)).toHaveText(KEEPS('1 year'))

    await choose(page, 90)
    await question(page).getByRole('button', { name: 'Delete older changes' }).click()
    await expect(question(page)).toHaveCount(0)
    await expect(change(page)).toBeFocused()
    await expect(line(page)).toHaveText(KEEPS('90 days'))

    await change(page).click()
    await expect(page.getByTestId('audit-time-never')).toHaveText('Never delete')
    await page.getByTestId('audit-time-never').click()
    await expect(line(page)).toHaveText(KEEPS_ALL)
    await expect(question(page)).toHaveCount(0)

    await choose(page, 1095)
    await expect(question(page)).toContainText(olderThan('3 years'))
    await question(page).getByRole('button', { name: 'Delete older changes' }).click()
    await expect(line(page)).toHaveText(KEEPS('3 years'))
    await expectSaved(page, second, 1095, '3 years')
})

test('the question goes away when another owner makes the time as short', async ({
    page,
    startSecondServer,
}) => {
    const second = await startSecondServer()
    await openOwnLog(page, second)
    await choose(page, 1095)
    await expect.poll(async () => (await storedRow(second))?.value).toBe(1095)
    await choose(page, 365)
    await expect(question(page)).toBeVisible()

    await askAsOwner(second, 'write', {
        ops: [
            {
                op: 'update',
                collection: 'core/settings',
                id: (await storedRow(second))?.id,
                set: { value: 90 },
            },
        ],
    })
    // To keep for 1 year is now longer, and "Delete older changes" would not be true
    await expect(question(page)).toHaveCount(0)
    await expect(line(page)).toHaveText(KEEPS('90 days'))

    // The old question does not come back when it would be true again
    await choose(page, 'never')
    await expect(line(page)).toHaveText(KEEPS_ALL)
    await expect(question(page)).toHaveCount(0)
})

test('a stored time that is not valid says it, and each time with an end asks', async ({
    page,
    startSecondServer,
}) => {
    const second = await startSecondServer()
    await makeRow(second, 365)
    await changeAnswers(page, {
        refuse: () => undefined,
        change: answer => spoiled(answer) as typeof answer,
    })
    await openOwnLog(page, second)
    await expect(line(page)).toHaveText(NOT_VALID)
    await choose(page, 1095)
    await expect(question(page)).toContainText(olderThan('3 years'))
})

test.describe('on a phone, with a finger', () => {
    test.use({ viewport: PHONE, hasTouch: true, isMobile: true })

    test('an owner sets a shorter time', async ({ page, startSecondServer }) => {
        const second = await startSecondServer()
        await openOwnLog(page, second)
        await choose(page, 365)
        await expect(line(page)).toHaveText(KEEPS('1 year'))
        const box = await change(page).boundingBox()
        expect(box?.height).toBeGreaterThanOrEqual(43.5)
        expect(box?.width).toBeGreaterThanOrEqual(43.5)
        const overflow = await page
            .getByTestId('audit-list')
            .evaluate(list => list.scrollWidth - list.clientWidth)
        expect(overflow).toBeLessThanOrEqual(0)

        await change(page).tap()
        await page.getByTestId('audit-time-90').tap()
        await question(page).getByRole('button', { name: 'Delete older changes' }).tap()
        await expect(line(page)).toHaveText(KEEPS('90 days'))
        await expectSaved(page, second, 90, '90 days')
    })
})

test('an admin reads the time and cannot change it', async ({ page, newMember }) => {
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password)
    await openAuditLog(page)
    await expect(line(page)).toHaveText(KEEPS('90 days'))
    await expect(change(page)).toHaveCount(0)
})

test('a time that does not load shows no time', async ({ page }) => {
    let isRefusing = true
    await changeAnswers(page, {
        refuse: request =>
            isRefusing && JSON.stringify(request).includes('audit_log_days')
                ? 'too_many_rows'
                : undefined,
    })
    await login(page)
    await openAuditLog(page)
    const failure = page.getByTestId('audit-time-failure')
    await expect(failure).toContainText('The time that the log keeps changes did not load.')
    await expect(line(page)).toHaveCount(0)
    await expect(change(page)).toHaveCount(0)
    isRefusing = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(line(page)).toHaveText(KEEPS('90 days'))
})
