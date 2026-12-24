// The limit of the storage of each user, and who uses the storage. No package of core stores data that counts, so the
// counters come from the seed `test-storage`. That a write over the limit is refused is in the tests of
// packages/core/server/internal/quota/.
import type { Locator, Page } from '@playwright/test'
import { deleteUser, disableUser, newMemberOf } from './harness/accounts'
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

/** The limit of the seed `test-storage`, in bytes. */
const SEED_LIMIT = '5400000000'

/** The elements around `part` that are wider inside than outside, so that they cut the content or scroll sideways. */
const tooWideAround = (part: Locator) =>
    part.evaluate(element => {
        const found: string[] = []
        for (let box = element.parentElement; box !== null; box = box.parentElement) {
            if (box.scrollWidth > box.clientWidth) found.push(box.outerHTML.slice(0, 200))
        }
        return found
    })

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
        // On a phone, the keyboard would cover the lists
        if (viewport) await expect(limit(page)).not.toBeFocused()
        else await expect(limit(page)).toBeFocused()
        for (const part of [limit(page), total(page), row(page, TEST_COLLABORATOR_EMAIL)]) {
            expect(await tooWideAround(part)).toEqual([])
        }
    })
}

test('a region with a decimal comma: the comma and the point give the same number', async ({
    browser,
    startSecondServer,
}) => {
    const second = await startSecondServer()
    const context = await browser.newContext({ locale: 'de-DE' })
    const page = await context.newPage()
    await login(page, { startAt: second.url })
    await openStorage(page)
    await limit(page).fill('')
    // Key by key, as a person types: the field reads the text again after each key
    await limit(page).pressSequentially('1,5')
    await expect(limit(page)).toHaveValue('1,5')
    await limit(page).blur()
    await expect(limit(page)).toHaveValue('1.5')
    await limit(page).press('Enter')
    await expect(saveButton(page)).toBeDisabled()
    await page.reload()
    await expect(limit(page)).toHaveValue('1.5')
    await limit(page).fill('')
    await limit(page).pressSequentially('2.5')
    await expect(limit(page)).toHaveValue('2.5')

    // Never another number than the typed one: it was 1.2345
    await limit(page).fill('')
    await limit(page).pressSequentially('1.234,5')
    await expect(limit(page)).toHaveValue('1.234,5')
    await limit(page).press('Enter')
    await expect(saveButton(page)).toBeDisabled()
    await page.reload()
    await expect(limit(page)).toHaveValue('1234.5')
    await expect(limit(page)).not.toHaveAttribute('aria-invalid')
    await limit(page).fill('1.2,5')
    // One element, with the role that a screen reader speaks, and the input names it
    const text = 'Enter a number, or leave the field empty'
    await expect(page.getByRole('alert').filter({ hasText: text })).toHaveCount(1)
    await expect(page.getByText(text)).toHaveCount(1)
    await expect(limit(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(limit(page)).toHaveAccessibleDescription(text)
    await limit(page).press('Enter')
    await expect(limit(page)).toHaveValue('1.2,5')
    await page.reload()
    await expect(limit(page)).toHaveValue('1234.5')
    await context.close()
})

test('a stored limit that is not valid shows an error, and an owner repairs it', async ({
    page,
    startSecondServer,
}) => {
    const second = await startSecondServer()
    // The server refuses to store such a value, so the page gets it in place of the limit of the seed
    let changed = 0
    await page.routeWebSocket('**/ws', socket => {
        socket.connectToServer().onMessage(message => {
            const text = String(message)
            if (text.includes(SEED_LIMIT)) changed += 1
            socket.send(text.replaceAll(SEED_LIMIT, '"5 GB"'))
        })
    })
    await login(page, { startAt: second.url })
    await openStorage(page)
    expect(changed).toBeGreaterThan(0)
    const error = page.getByText('The stored limit is not valid', { exact: false })
    await expect(error).toBeVisible()
    await expect(limit(page)).toHaveValue('')
    await expect(page.getByText(/over the limit/i)).toHaveCount(0)
    // An empty field is a repair too: it stores "no limit"
    await saveButton(page).click()
    await expect(error).toHaveCount(0)
    await expect(saveButton(page)).toBeDisabled()
    await page.reload()
    await expect(limit(page)).toHaveValue('')
    await expect(error).toHaveCount(0)
})

test('a disabled user stays in the list, with a mark', async ({ page, server, newMember }) => {
    const { id, email } = await newMember()
    await login(page)
    await openStorage(page)
    await expect(row(page, email)).toBeVisible()
    await expect(row(page, email)).not.toContainText('Disabled')
    await disableUser(server, id)
    await expect(row(page, email)).toContainText('Disabled')
})

test('an owner sets the first limit, changes it and removes it', async ({
    page,
    startSecondServer,
}) => {
    // An environment with no row for the limit
    const second = await startSecondServer('test')
    await login(page, { startAt: second.url })
    await openStorage(page)
    await expect(limit(page)).toHaveValue('')
    await expect(page.getByText('Leave it empty, or enter 0, for no limit.')).toBeVisible()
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
        const index = page.getByTestId('settings-index')
        const links = index.getByRole('link')
        // By id: a package can have a link whose text holds "Labels" too
        await expect(index.getByTestId('settings-link-account-labels')).toBeVisible()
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
