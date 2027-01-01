// A manager removes a member for ever. `offboard.test.ts` of core has what the server does with the work, and
// `org-roles.test.ts` who can do it. The counts and the refusal of a package are those of the fixture `notestub`.
import type { Browser, Page, Route } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { changeRole, disableUser, enableUser } from './harness/accounts'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import {
    findMember,
    login,
    loginAs,
    memberRow,
    memberSearch,
    navigateToPackage,
    openMembers,
    openSettingsItem,
    PHONE,
    sendInvite,
    TEST_USER_EMAIL,
    TEST_USER_NAME,
} from './helpers'
import { addNote, addNotes, notesOf, ONLY_KEY } from './note-stub'

const NAME = 'New User'
const ONE_USER = '**/api/auth/admin/users/*'

const drawer = (page: Page) => page.getByRole('dialog', { name: NAME, exact: true })
const question = (page: Page) => page.getByTestId('member-remove-dialog')
const confirmButton = (page: Page) => page.getByTestId('member-remove-confirm')
const nameField = (page: Page) => page.getByTestId('member-remove-name')
const preview = (page: Page) => page.getByTestId('member-remove-preview')
const guestNote = (page: Page) => page.getByTestId('heir-guest-note')
const GUEST_NOTE =
    'A guest cannot own shared links or rules of the organization. The links close, also those that the new owner has already, and the rules go off. The guest gets the reports, published reports too, and can change, share and delete them. Nobody can delete a report that comes with an app.'

async function openRemoval(page: Page, email: string) {
    await openMembers(page)
    await (await findMember(page, email)).click()
    await expect(drawer(page)).toContainText(email)
    await page.getByTestId('member-remove').click()
    await expect(question(page)).toBeVisible()
}

/** After `openRemoval`, whose search is still on: with no search, the row could also be out of the window of the list. */
async function expectRemoved(page: Page, email: string) {
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(memberSearch(page)).toHaveValue(email)
    await expect(memberRow(page, email)).toHaveCount(0)
    await expect(page.getByText('No member found', { exact: true })).toBeVisible()
    await expect(page.getByTestId('members-list')).toBeFocused()
}

type Account = { email: string; password: string }

/** A browser of its own, signed in as `account`. */
async function openAs(browser: Browser, { email, password }: Account) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await loginAs(page, email, password)
    return { page, close: () => context.close() }
}

const isDelete = (route: Route) => route.request().method() === 'DELETE'

for (const { layout, viewport } of [
    { layout: 'wide', viewport: { width: 1280, height: 720 } },
    { layout: 'phone', viewport: PHONE },
]) {
    test(`an owner removes a member, who is signed out at once, ${layout}`, async ({
        page,
        browser,
        newMember,
    }) => {
        const account = await newMember()
        const context = await browser.newContext()
        const member = await context.newPage()
        await loginAs(member, account.email, account.password)

        await page.setViewportSize(viewport)
        await login(page)
        await askForProof(page, '/api/auth/admin/users/*')
        await openRemoval(page, account.email)
        await expect(question(page)).toContainText('The name and the avatar stay')
        await expect(question(page)).toContainText('This is final')
        await expect(page.getByTestId('work-keep')).toBeChecked()

        await expect(confirmButton(page)).toBeDisabled()
        await nameField(page).fill('New')
        await expect(confirmButton(page)).toBeDisabled()
        await nameField(page).fill('new user ')
        await expect(confirmButton(page)).toBeEnabled()
        await confirmButton(page).click()
        await page.getByTestId('reauth-password').fill('TestUser1234!')
        await page.getByTestId('reauth-submit').click()
        await expectRemoved(page, account.email)
        await expect(member.getByTestId('identifier')).toBeVisible()
        await context.close()

        // The address is free again
        await memberSearch(page).fill('')
        await sendInvite(page, { name: NAME, email: account.email, password: '' })
        await expect(await findMember(page, account.email)).toContainText('Invited')
    })

    test(`the work goes to a person that the owner chooses, ${layout}`, async ({
        page,
        browser,
        newMember,
    }) => {
        const leaver = await newMember('admin')
        const guest = await newMember('guest')
        const heir = await newMember()
        const worker = await openAs(browser, leaver)
        await makeOrgRule(worker.page)
        await addNotes(worker.page, ['A bolt', ONLY_KEY, 'A nut'])
        await page.setViewportSize(viewport)
        await login(page)
        await openRemoval(page, leaver.email)
        await page.getByTestId('work-give').click()
        await nameField(page).fill(NAME)
        await expect(confirmButton(page)).toBeDisabled()

        const find = page.getByRole('textbox', { name: 'Find the new owner', exact: true })
        await find.fill(leaver.email)
        await expect(question(page)).toContainText('No person found')

        // A guest can get the work, and the manager reads first what a guest cannot own
        await find.fill(guest.email)
        const guestRow = page.getByRole('button', {
            name: `Give the work to ${NAME}, a guest`,
            exact: true,
        })
        await expect(guestRow).toContainText('Guest')
        await guestRow.click()
        await expect(
            page.getByRole('group', { name: `The new owner is ${NAME}, a guest`, exact: true })
        ).toContainText('Guest')
        await expect(guestNote(page)).toHaveText(GUEST_NOTE)
        await expect(page.getByTestId('rules-not-moved')).toContainText('1 rule')
        await expect(confirmButton(page)).toBeEnabled()
        await page.getByRole('button', { name: 'Choose another person', exact: true }).click()
        await expect(find).toBeFocused()

        await find.fill(TEST_USER_EMAIL)
        await page.getByTestId(`heir-${TEST_USER_EMAIL}`).click()
        await expect(page.getByTestId('heir-chosen')).toContainText(TEST_USER_NAME)
        await expect(page.getByTestId('work-of-notestub')).toHaveText(
            'Note StubNotes3Keys handed over1'
        )
        await expect(page.getByTestId('work-of-core')).toContainText('that get the new owner1')
        await expect(page.getByTestId('rules-not-moved')).toHaveCount(0)
        await expect(guestNote(page)).toHaveCount(0)

        await page.getByRole('button', { name: 'Choose another person', exact: true }).click()
        await expect(preview(page)).toHaveCount(0)
        await expect(confirmButton(page)).toBeDisabled()
        // A member cannot own a rule of the organization
        await find.fill(heir.email)
        await page.getByTestId(`heir-${heir.email}`).click()
        await expect(page.getByTestId('rules-not-moved')).toContainText('1 rule')
        await expect(question(page)).not.toContainText('published reports too')
        await expect(confirmButton(page)).toBeEnabled()

        await addNote(worker.page, 'A note after the count')
        await expect(notesOf(worker.page)).toHaveCount(4)
        await worker.close()

        const sent = page.waitForRequest(request => request.method() === 'DELETE')
        await confirmButton(page).click()
        const { searchParams } = new URL((await sent).url())
        expect([...searchParams.keys()]).toEqual(['transferTo'])
        await expectRemoved(page, leaver.email)
        await expect(page.getByText(/The work changed after the count\..*Notes: 4/)).toBeVisible()

        const owner = await openAs(browser, heir)
        await navigateToPackage(owner.page, 'notestub')
        await expect(notesOf(owner.page)).toHaveCount(4)
        await owner.close()
    })
}

/** An owner or an admin makes a rule of the organization. */
async function makeOrgRule(page: Page) {
    await openSettingsItem(page, 'Rules')
    await page.getByTestId('rules-tab-org').click()
    await page.getByTestId('rule-new').click()
    await page.getByTestId('rule-name').fill('Rule of a leaver')
    await page.getByRole('button', { name: /^Trigger: / }).click()
    await page.getByTestId('trigger-option-core:manual').click()
    await page.getByRole('button', { name: 'add action', exact: true }).click()
    await page.getByTestId('action-option-core:notify').click()
    await page.getByTestId('rule-param-title').getByRole('textbox').fill('t')
    await page.getByTestId('rule-builder-save').click()
    await expect(page.getByTestId('rule-builder')).toHaveCount(0)
}

test('the work is counted again when the chosen person becomes a guest', async ({
    page,
    browser,
    server,
    newMember,
}) => {
    const leaver = await newMember('admin')
    const heir = await newMember('admin')
    const worker = await openAs(browser, leaver)
    await makeOrgRule(worker.page)
    await worker.close()
    await login(page)
    await openRemoval(page, leaver.email)
    await nameField(page).fill(NAME)
    await page.getByTestId('work-give').click()
    await page.getByRole('textbox', { name: 'Find the new owner', exact: true }).fill(heir.email)
    await page.getByTestId(`heir-${heir.email}`).click()
    await expect(page.getByTestId('work-of-core')).toContainText('that get the new owner1')
    await expect(guestNote(page)).toHaveCount(0)

    // The button is off until the new count is there
    const answer = Promise.withResolvers<void>()
    await page.route(ONE_USER, async route => {
        if (isDelete(route)) await answer.promise
        return route.fallback()
    })
    await changeRole(server, heir.id, 'guest')
    await expect(page.getByTestId('heir-chosen')).toContainText('Guest')
    await expect(guestNote(page)).toHaveText(GUEST_NOTE)
    await expect(preview(page)).toContainText('Counting the work')
    await expect(confirmButton(page)).toBeDisabled()
    answer.resolve()
    await expect(page.getByTestId('rules-not-moved')).toContainText('1 rule')
    await expect(page.getByTestId('work-of-core')).not.toContainText('that get the new owner')
    await expect(confirmButton(page)).toBeEnabled()

    await changeRole(server, heir.id, 'admin')
    await expect(page.getByTestId('work-of-core')).toContainText('that get the new owner1')
    await expect(guestNote(page)).toHaveCount(0)
    await expect(page.getByTestId('rules-not-moved')).toHaveCount(0)
    await expect(confirmButton(page)).toBeEnabled()
})

test('a chosen person who is disabled is not chosen any more', async ({
    page,
    server,
    newMember,
}) => {
    const leaver = await newMember()
    const heir = await newMember('admin')
    let reads = 0
    page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => {
            if (String(payload).includes('"core.persons"')) reads += 1
        })
    )
    await login(page)
    await openRemoval(page, leaver.email)
    await nameField(page).fill(NAME)
    // The list has all persons of the organization, so only the choice of an heir reads it
    expect(reads).toBe(0)
    await page.getByTestId('work-give').click()
    await expect.poll(() => reads).toBe(1)
    const find = page.getByRole('textbox', { name: 'Find the new owner', exact: true })
    await find.fill(heir.email)
    await page.getByTestId(`heir-${heir.email}`).click()
    await expect(preview(page)).toContainText('owns no work')
    await expect(confirmButton(page)).toBeEnabled()
    // Also after the count: the poll above passes before a second read
    expect(reads).toBe(1)

    await disableUser(server, heir.id)
    await expect(page.getByTestId('heir-chosen')).toHaveCount(0)
    await expect(preview(page)).toHaveCount(0)
    await expect(confirmButton(page)).toBeDisabled()
    await expect(question(page)).toContainText('No person found')

    // The person is in the list again, and the manager must choose again
    await enableUser(server, heir.id)
    await expect(page.getByTestId(`heir-${heir.email}`)).toBeVisible()
    await expect(confirmButton(page)).toBeDisabled()
})

test('the server counts the work, and a count that failed keeps the button off', async ({
    page,
    browser,
    newMember,
}) => {
    const account = await newMember('admin')
    const { email } = account
    const worker = await openAs(browser, account)
    await makeOrgRule(worker.page)
    await worker.close()
    await login(page)
    await askForProof(page, '/api/auth/admin/users/*')
    await openRemoval(page, email)
    await nameField(page).fill(NAME)
    await page.getByTestId('work-give').click()
    await page
        .getByRole('textbox', { name: 'Find the new owner', exact: true })
        .fill(TEST_USER_EMAIL)
    await page.getByTestId(`heir-${TEST_USER_EMAIL}`).click()
    await expect(page.getByTestId('reauth-password')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(preview(page)).toContainText('you gave no proof')
    await expect(confirmButton(page)).toBeDisabled()
    await preview(page).getByRole('button', { name: 'Count again', exact: true }).click()
    await expect(page.getByTestId('work-of-core')).toHaveText(
        'OrganizationRules of the organization that get the new owner1'
    )
    await expect(confirmButton(page)).toBeEnabled()

    // With no new owner, the manager reads after the removal that the rule stopped
    await page.getByTestId('work-keep').click()
    await confirmButton(page).click()
    await expectRemoved(page, email)
    await expect(page.getByText(`1 rule of ${NAME} stopped.`)).toBeVisible()
})

// The dialog has no code of its own for a phone, and the tests above run it at both sizes
test('with no new owner, a published report goes to the owner, and a draft with no share is deleted', async ({
    page,
    server,
    newMember,
}) => {
    const { id, email } = await newMember('admin')
    const reader = await newMember()
    const leaver = await server.signInAs(email)
    const [published, draft] = [`Published ${id}`, `Draft ${id}`]
    // Only an owner or an admin publishes.
    // raw write: no screen makes or shows a report yet, so the routes of `notestub` do it, as the user: this test does not
    // cover the write of a report
    for (const report of [
        { title: published, published: true },
        { title: draft, published: false },
        { title: `Shared ${id}`, published: false, sharedWith: reader.id },
    ]) {
        const body = JSON.stringify(report)
        const { status } = await leaver.fetch('/api/notestub/reports', { method: 'POST', body })
        expect(status).toBe(200)
    }

    await login(page)
    await openRemoval(page, email)
    await expect(page.getByTestId('work-keep')).toBeChecked()
    await expect(question(page)).toContainText(
        'Published reports go to an owner or an admin. Shared report drafts stay. Report drafts that are not shared are deleted.'
    )
    await expect(page.getByTestId('member-remove-drafts')).toHaveText(
        '1 report draft that is not shared will be deleted.'
    )
    await nameField(page).fill(NAME)
    await confirmButton(page).click()
    await expectRemoved(page, email)
    await expect(
        page.getByText(
            `1 report of ${NAME} went to an owner or an admin. 1 report draft of ${NAME} that was not shared is deleted. 1 shared report draft of ${NAME} stayed.`,
            { exact: true }
        )
    ).toBeVisible()

    const owner = await server.signInAs(TEST_USER_EMAIL)
    const titles = await (await owner.fetch('/api/notestub/reports')).json()
    expect(titles).toContain(published)
    expect(titles).not.toContain(draft)
})

test('a count of the drafts that failed says so, and the button stays on', async ({
    page,
    server,
    newMember,
}) => {
    const { email } = await newMember()
    const leaver = await server.signInAs(email)
    const body = JSON.stringify({ title: `A draft of ${email}`, published: false })
    // raw write: no screen makes a report yet, so the route of `notestub` does it, as the user
    const { status } = await leaver.fetch('/api/notestub/reports', { method: 'POST', body })
    expect(status).toBe(200)

    const count = await holdWrites(page, { call: 'core.removalDrafts' })
    await login(page)
    count.start()
    await openRemoval(page, email)
    await count.refuse('internal')

    const failure = page.getByTestId('member-remove-drafts-failure')
    await expect(failure).toContainText('The report drafts are not counted.')
    await nameField(page).fill(NAME)
    await expect(confirmButton(page)).toBeEnabled()

    await failure.getByRole('button', { name: 'Count again', exact: true }).click()
    await count.accept()
    await expect(page.getByTestId('member-remove-drafts')).toHaveText(
        '1 report draft that is not shared will be deleted.'
    )
    await expect(failure).toHaveCount(0)
})

test('a dialog that closes with no removal gives the focus back', async ({ page, newMember }) => {
    const { email } = await newMember()
    await login(page)
    await openRemoval(page, email)
    await nameField(page).fill(NAME)
    await question(page).getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.getByTestId('member-remove')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(memberRow(page, email)).toBeFocused()
})

test('a package that refuses tells why, and the member stays until the work has a new owner', async ({
    page,
    browser,
    newMember,
}) => {
    const account = await newMember()
    const worker = await openAs(browser, account)
    await addNotes(worker.page, [ONLY_KEY])
    await login(page)
    await openRemoval(page, account.email)
    await nameField(page).fill(NAME)
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(question(page).getByRole('alert')).toHaveText(
        'This person has the only key. Give the key to another person first.'
    )
    await expect(nameField(page)).toBeFocused()
    // The member is still signed in and can still write
    await addNote(worker.page, 'A bolt')
    await expect(notesOf(worker.page)).toHaveCount(2)
    await worker.close()

    const heir = await newMember()
    await page.getByTestId('work-give').click()
    await page.getByRole('textbox', { name: 'Find the new owner', exact: true }).fill(heir.email)
    await page.getByTestId(`heir-${heir.email}`).click()
    await expect(page.getByTestId('work-of-notestub')).toContainText('Keys handed over1')
    await confirmButton(page).click()
    await expectRemoved(page, account.email)
})

test('after a lost answer, the dialog tells if the person is still a member', async ({
    page,
    newMember,
}) => {
    const { email } = await newMember()
    let isSent = false
    await page.route(ONE_USER, async route => {
        if (!isDelete(route)) return route.fallback()
        if (isSent) await route.fetch()
        return route.abort()
    })
    await login(page)
    await openRemoval(page, email)
    await nameField(page).fill(NAME)
    await confirmButton(page).click()
    await expect(question(page).getByRole('alert')).toContainText(
        `${NAME} was still a member a moment ago`
    )

    // Now the server does the work, and only its answer is lost
    isSent = true
    await confirmButton(page).click()
    await expectRemoved(page, email)
})
