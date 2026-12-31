// How long the audit log keeps a change. That the server deletes older entries, and whom it refuses, is in
// packages/core/server/internal/org/old-audit.test.ts.
//
// The tests that change the time have a server of their own: the specs of a worker share one, and its audit log.
import type { Page } from '@playwright/test'
import { changeAnswers } from './changed-answers'
import { expect, test } from './harness/test'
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
    `The app deletes the changes that are older than ${time}. You cannot get them back.`

async function openAuditLog(page: Page) {
    await openSettingsItem(page, 'Audit log')
    await expect(page.getByRole('textbox', { name: 'Search the changes' })).toBeVisible()
}

async function choose(page: Page, time: 90 | 365 | 1095 | 'never') {
    await change(page).click()
    await page.getByTestId(`audit-time-${time}`).click()
}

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
    await loginAs(page, TEST_USER_EMAIL, TEST_USER_PASSWORD, { startAt: second.url })
    await openAuditLog(page)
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

    await choose(page, 'never')
    await expect(line(page)).toHaveText(KEEPS_ALL)
    await expect(question(page)).toHaveCount(0)

    await choose(page, 1095)
    await expect(question(page)).toContainText(olderThan('3 years'))
    await question(page).getByRole('button', { name: 'Delete older changes' }).click()
    await expect(line(page)).toHaveText(KEEPS('3 years'))

    // The server has it, not only this page. A value that is not valid deletes nothing, so each time with an end asks
    await changeAnswers(page, {
        refuse: () => undefined,
        change: answer => spoiled(answer) as typeof answer,
    })
    await page.reload()
    await expect(line(page)).toHaveText(NOT_VALID)
    await choose(page, 1095)
    await expect(question(page)).toContainText(olderThan('3 years'))
})

test.describe('on a phone, with a finger', () => {
    test.use({ viewport: PHONE, hasTouch: true, isMobile: true })

    test('an owner sets a shorter time', async ({ page, startSecondServer }) => {
        const second = await startSecondServer()
        await loginAs(page, TEST_USER_EMAIL, TEST_USER_PASSWORD, { startAt: second.url })
        await openAuditLog(page)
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
