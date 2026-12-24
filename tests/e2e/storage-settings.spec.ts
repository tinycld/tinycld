// The limit of the storage of each user, and who uses the storage. No package of core stores data that counts, so the
// counters come from the seed `test-storage`. The users of a list with more than one page come from the seed
// `test-many-users`: 57 invites and sign-ups are too slow, and the server permits only 30 invites in 15 minutes. That a
// write over the limit is refused is in the tests of packages/core/server/internal/quota/. No client can change a total,
// so no spec shows that a new total loads the list again.
import type { Locator, Page } from '@playwright/test'
import { deleteUser, disableUser, newMemberOf, ownerOf } from './harness/accounts'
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
        // The largest use first, then by name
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

const MANY_USERS = 'test-many-users'
/** The last user of that seed: no storage, and the last name. It is on the second page. */
const LAST_EMAIL = 'user@tinycld.org'

/**
 * Answers the calls of the list in place of the server while `reason` has a text, or holds them. `start` names the calls:
 * each one, or only those of a next page. Call it before the page loads the app.
 */
async function changeListCalls(page: Page) {
    const state: { reason?: string; isHeld?: boolean; onlyNext?: boolean } = {}
    let release = () => {}
    let count = 0
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const { t, id, name, args } = JSON.parse(String(message))
            const isOfList = t === 'call' && name === 'core.storageUseByUser'
            if (isOfList) count += 1
            const isMeant = isOfList && (!state.onlyNext || args.after !== undefined)
            if (isMeant && state.reason !== undefined) {
                const error = { code: 'rejected', message: 'text', reason: state.reason }
                socket.send(JSON.stringify({ t: 'callResult', id, ok: false, error }))
            } else if (isMeant && state.isHeld) release = () => server.send(message)
            else server.send(message)
        })
    })
    return {
        count: () => count,
        start: (next: typeof state) => Object.assign(state, next),
        stop() {
            state.reason = undefined
            state.isHeld = false
            release()
        },
    }
}

const failure = (page: Page) => page.getByTestId('storage-failure')

/** Turns the wheel until `part` is there. Only the rows near the screen are in the page. */
async function scrollTo(page: Page, part: Locator, step = 1500) {
    await page
        .getByText('Used by each user')
        .or(page.getByTestId(/^storage-user-/))
        .first()
        .hover()
    await expect(async () => {
        await page.mouse.wheel(0, step)
        await expect(part).toBeInViewport({ timeout: 500 })
    }).toPass()
}

/** The place of `part` on the screen, which changes when the list scrolls. */
const topOf = async (part: Locator) => Math.round((await part.boundingBox())?.y ?? Number.NaN)

for (const { layout, viewport } of [
    { layout: 'wide', viewport: null },
    { layout: 'phone', viewport: PHONE },
]) {
    test(`more users than a page: the scroll loads them, and the typed limit stays, ${layout}`, async ({
        page,
        startSecondServer,
    }) => {
        if (viewport) await page.setViewportSize(viewport)
        const second = await startSecondServer(MANY_USERS)
        const calls = await changeListCalls(page)
        calls.start({ isHeld: true, onlyNext: true })
        await login(page, { startAt: second.url })
        await openStorage(page)
        await expect(row(page, 'person01@tinycld.org')).toContainText('57.0 MB')
        await limit(page).fill('12')
        // The next page did not come yet: the last row is the 50th
        await scrollTo(page, page.getByTestId('storage-loading'))
        await expect(row(page, 'person50@tinycld.org')).toBeVisible()
        await expect(row(page, 'person51@tinycld.org')).toHaveCount(0)
        calls.stop()
        await scrollTo(page, row(page, LAST_EMAIL))
        await expect(row(page, LAST_EMAIL)).toContainText('0 B')
        await expect(page.getByTestId('storage-loading')).toHaveCount(0)
        await expect(limit(page)).toBeFocused()
        await expect(limit(page)).toHaveValue('12')
        await scrollTo(page, limit(page), -1500)
        await expect(limit(page)).toHaveValue('12')
    })
}

test('a change of a user shows on a later page, and the list does not move', async ({
    page,
    startSecondServer,
}) => {
    const second = await startSecondServer(MANY_USERS)
    await login(page, { startAt: second.url })
    await openStorage(page)
    await scrollTo(page, row(page, LAST_EMAIL))
    const person = row(page, 'person57@tinycld.org')
    await expect(person).toBeInViewport()
    const before = await topOf(person)
    const { users } = await (await ownerOf(second)).admin.users({ limit: 100 })
    const { id = '' } = users.find(({ email }) => email === 'person57@tinycld.org') ?? {}
    await disableUser(second, id)
    await expect(person).toContainText('Disabled')
    expect(await topOf(person)).toBe(before)
})

test('a next page that does not load has a sentence and a button', async ({
    page,
    startSecondServer,
}) => {
    const second = await startSecondServer(MANY_USERS)
    const calls = await changeListCalls(page)
    calls.start({ reason: 'broken', onlyNext: true })
    await login(page, { startAt: second.url })
    await openStorage(page)
    await scrollTo(page, failure(page))
    await expect(failure(page).getByRole('alert')).toHaveText('More users did not load.')
    await expect(row(page, 'person50@tinycld.org')).toBeVisible()
    calls.stop()
    calls.start({ isHeld: true, onlyNext: true })
    await failure(page).getByRole('button', { name: 'Try again' }).press('Enter')
    await expect(page.getByRole('progressbar', { name: 'Loading users' })).toBeVisible()
    // The button is gone, and the focus is not back at the start of the page
    await expect(page.getByTestId('storage-end')).toBeFocused()
    calls.stop()
    await expect(failure(page)).toHaveCount(0)
    await scrollTo(page, row(page, LAST_EMAIL))
})

test('the list is read again when the user comes back to the screen', async ({ page }) => {
    const calls = await changeListCalls(page)
    await login(page)
    await openStorage(page)
    await expect(row(page, TEST_COLLABORATOR_EMAIL)).toBeVisible()
    // The reads of the start: a later one of them would show the same
    await expect(async () => {
        const before = calls.count()
        await page.waitForTimeout(3_000)
        expect(calls.count()).toBe(before)
    }).toPass()
    await openSettingsItem(page, 'Labels')
    await expect(limit(page)).toBeHidden()
    calls.start({ reason: 'broken' })
    await openStorage(page)
    await expect(failure(page).getByRole('alert')).toHaveText(
        'The list can be out of date, because the last update did not load.'
    )
    await expect(row(page, TEST_COLLABORATOR_EMAIL)).toBeVisible()
})

test('a list that does not load keeps the limit and the total', async ({ page }) => {
    const calls = await changeListCalls(page)
    calls.start({ reason: 'broken' })
    await login(page)
    await openStorage(page)
    await expect(failure(page).getByRole('alert')).toHaveText('The users did not load.')
    await expect(limit(page)).toHaveValue('5.03')
    await expect(total(page)).toContainText('11.0 GB')
    calls.stop()
    await failure(page).getByRole('button', { name: 'Try again' }).click()
    await expect(row(page, TEST_COLLABORATOR_EMAIL)).toBeVisible()
    await expect(failure(page)).toHaveCount(0)
})

// The real refusal needs more than 20,000 users. The tests of the function have it
test('an organization that is too large for the list gets a sentence, and no part of the list', async ({
    page,
}) => {
    const calls = await changeListCalls(page)
    calls.start({ reason: 'too_many_users' })
    await login(page)
    await openStorage(page)
    const text = 'This organization has too many users for this list.'
    await expect(page.getByRole('alert').filter({ hasText: text })).toBeVisible()
    await expect(page.getByTestId(/^storage-user-/)).toHaveCount(0)
    await expect(total(page)).toContainText('11.0 GB')
    await expect(limit(page)).toHaveValue('5.03')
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
