// The limit of the storage of each user, and who uses the storage. No package of core stores data that counts, so the
// counters come from the seed `test-storage`. That a write over the limit is refused is in the tests of
// packages/core/server/internal/quota/.
import type { Page } from '@playwright/test'
import { deleteUser, newMemberOf } from './harness/accounts'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import {
    login,
    loginAs,
    openSettings,
    openSettingsItem,
    PHONE,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_NAME,
} from './helpers'

test.use({ seedEnv: 'test-storage' })

const limit = (page: Page) => page.getByRole('textbox', { name: 'Limit (GB)', exact: true })
/** During a save the button has another name. So after a change, a disabled one with this name says that the save ended. */
const saveButton = (page: Page) => page.getByRole('button', { name: 'Save Limit', exact: true })
const total = (page: Page) => page.getByTestId('storage-total')
const row = (page: Page, email: string) => page.getByTestId(`storage-user-${email}`)

async function openStorage(page: Page) {
    await openSettingsItem(page, 'Storage')
    await expect(limit(page)).toBeVisible()
}

/** The writes of settings that this page sends from now on. Call it before the page loads the app. */
function recordSettingWrites(page: Page): string[] {
    const writes: string[] = []
    page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => {
            const text = String(payload)
            if (text.includes('"t":"write"') && text.includes('core/settings')) writes.push(text)
        })
    )
    return writes
}

for (const { layout, viewport } of [
    { layout: 'wide', viewport: null },
    { layout: 'phone', viewport: PHONE },
]) {
    test(`an owner sees who uses the storage, ${layout}`, async ({ page }) => {
        if (viewport) await page.setViewportSize(viewport)
        await login(page)
        await openStorage(page)
        await expect(limit(page)).toBeFocused()
        await expect(limit(page)).toHaveValue('5.03')
        await expect(saveButton(page)).toBeDisabled()
        // The largest use first, then by email
        // Other tests of the worker add users with the name "New User"
        const rows = page.getByTestId(/^storage-user-/).filter({ hasNotText: 'New User' })
        await expect(rows).toContainText([
            /Collaborator Tester.*6\.0 GB.*over the limit/i,
            /Storage Leaver.*1\.0 GB/,
            /Test User.*1\.0 GB/,
            /Admin.*0 B/,
        ])
        await expect(row(page, TEST_COLLABORATOR_EMAIL)).toContainText(TEST_COLLABORATOR_EMAIL)
        await expect(page.getByText(/over the limit/i)).toHaveCount(1)
        await expect(total(page)).toContainText('11.0 GB')
        const isTooWide = await page.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth
        )
        expect(isTooWide).toBe(false)
    })
}

test('an owner sets the first limit, changes it and removes it', async ({
    page,
    startSecondServer,
}) => {
    // An environment with no row for the limit
    const second = await startSecondServer('test')
    await login(page, { startAt: second.url })
    await openStorage(page)
    await expect(limit(page)).toHaveValue('')
    await expect(page.getByText('Leave it empty for no limit.')).toBeVisible()
    await limit(page).fill('5')
    await saveButton(page).click()
    await expect(saveButton(page)).toBeDisabled()
    await page.reload()
    await expect(limit(page)).toHaveValue('5')

    await limit(page).fill('1.5')
    await limit(page).press('ControlOrMeta+s')
    await expect(saveButton(page)).toBeDisabled()
    await page.reload()
    await expect(limit(page)).toHaveValue('1.5')

    await limit(page).fill('')
    await limit(page).press('Enter')
    await expect(saveButton(page)).toBeDisabled()
    await page.reload()
    await expect(limit(page)).toBeVisible()
    await expect(limit(page)).toHaveValue('')
})

test('a save with no change writes nothing, and a new limit changes the marks', async ({
    page,
    startSecondServer,
}) => {
    const writes = recordSettingWrites(page)
    const second = await startSecondServer()
    await login(page, { startAt: second.url })
    await openStorage(page)
    await limit(page).press('ControlOrMeta+s')
    await limit(page).press('Enter')
    await limit(page).fill('7')
    await expect(saveButton(page)).toBeEnabled()
    // The stored limit is not a number with two decimals, and the same text must not round it
    await limit(page).fill('5.03')
    await expect(saveButton(page)).toBeDisabled()
    await limit(page).press('Enter')

    await limit(page).fill('0.001')
    await limit(page).press('Enter')
    await expect(page.getByText('Use at most 2 decimals', { exact: true })).toBeVisible()

    const collaborator = row(page, TEST_COLLABORATOR_EMAIL)
    await limit(page).fill('6')
    await limit(page).press('Enter')
    // At the limit is not over it
    await expect(collaborator).not.toContainText(/over the limit/i)
    await expect(saveButton(page)).toBeDisabled()
    // One write for the new limit, and none for the steps before it
    expect(writes).toHaveLength(1)

    // 0 is the same as an empty field
    await limit(page).fill('')
    // Also after an earlier save on this page
    await limit(page).press('ControlOrMeta+s')
    await expect(saveButton(page)).toBeDisabled()
    await limit(page).fill('0')
    await limit(page).press('Enter')
    await expect(limit(page)).toHaveValue('')
    await expect(saveButton(page)).toBeDisabled()
    expect(writes).toHaveLength(2)
})

test('a refusal shows at the field, or above it when it names no field', async ({ page }) => {
    const writes = await holdWrites(page)
    await login(page)
    await openStorage(page)
    writes.start()
    await limit(page).fill('7')
    await saveButton(page).click()
    await expect(page.getByRole('button', { name: 'Saving…', exact: true })).toBeDisabled()
    const message = 'The limit is a whole number of bytes, 0 or more.'
    await writes.refuse({ code: 'rejected', reason: 'bad_limit', field: 'value', message })
    await expect(page.getByText(message, { exact: true })).toBeVisible()
    await expect(limit(page)).toHaveValue('7')

    await expect(saveButton(page)).toBeEnabled()
    await saveButton(page).click()
    await writes.refuse('rule_denied')
    await expect(page.getByText('You cannot change the storage limit.')).toBeVisible()
    await expect(page.getByText(message, { exact: true })).toHaveCount(0)
    await expect(limit(page)).toHaveValue('7')
    await expect(saveButton(page)).toBeEnabled()
})

test('the limit of another admin shows in a field with no change, and keeps a typed text', async ({
    page,
    browser,
    startSecondServer,
}) => {
    const second = await startSecondServer()
    const { email, password } = await newMemberOf(second, 'admin')
    await login(page, { startAt: second.url })
    await openStorage(page)
    const context = await browser.newContext()
    const other = await context.newPage()
    await loginAs(other, email, password, { startAt: second.url })
    await openStorage(other)

    await limit(other).fill('8')
    await limit(other).press('Enter')
    await expect(limit(page)).toHaveValue('8')
    await expect(saveButton(page)).toBeDisabled()
    await expect(page.getByText(/over the limit/i)).toHaveCount(0)

    await limit(page).fill('9')
    await limit(other).fill('2')
    await limit(other).press('Enter')
    await expect(page.getByText(/over the limit/i)).toHaveCount(1)
    await expect(limit(page)).toHaveValue('9')
    await limit(page).press('Enter')
    await expect(limit(other)).toHaveValue('9')
    await expect(saveButton(page)).toBeDisabled()
    await context.close()
})

test('a deleted user is not in the list, and the bytes stay in the total', async ({
    page,
    startSecondServer,
}) => {
    const second = await startSecondServer()
    await login(page, { startAt: second.url })
    await openStorage(page)
    await expect(row(page, 'leaver@tinycld.org')).toBeVisible()
    await deleteUser(second, 'leaver@tinycld.org')
    await expect(page.getByText('Storage Leaver')).toHaveCount(0)
    await expect(row(page, TEST_COLLABORATOR_EMAIL)).toContainText(TEST_COLLABORATOR_NAME)
    await expect(page.getByTestId(/^storage-user-/)).toHaveCount(3)
    await expect(total(page)).toContainText('11.0 GB')
})

for (const role of ['member', 'guest'] as const) {
    test(`a ${role} gets a sentence at the address, and no link`, async ({ page, newMember }) => {
        const { email, password } = await newMember(role)
        await loginAs(page, email, password, { startAt: '/a/settings/storage' })
        await expect(page.getByText('Only an owner or admin can change this.')).toBeVisible()
        await expect(limit(page)).toHaveCount(0)
        await openSettings(page)
        const links = page.getByTestId('settings-index').getByRole('link')
        await expect(links.filter({ hasText: 'Labels' })).toBeVisible()
        await expect(links.filter({ hasText: 'Storage' })).toHaveCount(0)
    })
}

test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('an owner sets the limit with the button', async ({ page, startSecondServer }) => {
        const second = await startSecondServer()
        await login(page, { startAt: second.url })
        await openStorage(page)
        await limit(page).fill('12')
        await saveButton(page).click()
        await expect(saveButton(page)).toBeDisabled()
        await expect(page.getByText(/over the limit/i)).toHaveCount(0)
        await page.reload()
        await expect(limit(page)).toHaveValue('12')
    })
})
