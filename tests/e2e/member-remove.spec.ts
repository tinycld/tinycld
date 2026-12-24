// A manager removes a member for ever. `offboard.test.ts` of core has what the server does with the work, and
// `org-roles.test.ts` who can do it. No package is in this app, so the counts of a package and its refusal are answers that
// the spec writes: they have the form that `offboard.test.ts` gets from the server.
import type { Browser, Page, Route } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { changeRole } from './harness/accounts'
import { expect, test } from './harness/test'
import {
    login,
    loginAs,
    openMembers,
    openSettingsItem,
    PHONE,
    sendInvite,
    TEST_COLLABORATOR_EMAIL,
    TEST_USER_EMAIL,
    TEST_USER_NAME,
} from './helpers'

const NAME = 'New User'
const ONE_USER = '**/api/auth/admin/users/*'

const row = (page: Page, email: string) => page.getByTestId(`member-row-${email}`)
const drawer = (page: Page) => page.getByRole('dialog', { name: NAME, exact: true })
const question = (page: Page) => page.getByTestId('member-remove-dialog')
const confirmButton = (page: Page) => page.getByTestId('member-remove-confirm')
const nameField = (page: Page) => page.getByTestId('member-remove-name')
const preview = (page: Page) => page.getByTestId('member-remove-preview')
const search = (page: Page) => page.getByRole('textbox', { name: 'Search members', exact: true })

async function openRemoval(page: Page, email: string) {
    await openMembers(page)
    await search(page).fill(email)
    await row(page, email).click()
    await expect(drawer(page)).toContainText(email)
    await page.getByTestId('member-remove').click()
    await expect(question(page)).toBeVisible()
}

async function expectRemoved(page: Page, email: string) {
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(row(page, email)).toHaveCount(0)
    await expect(page.getByTestId('members-list')).toBeFocused()
}

const isDryRun = (route: Route) => route.request().url().includes('dryRun=true')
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
        await search(page).fill('')
        await sendInvite(page, { name: NAME, email: account.email, password: '' })
        await search(page).fill(account.email)
        await expect(row(page, account.email)).toContainText('Invited')
    })

    test(`the work goes to a person that the owner chooses, ${layout}`, async ({
        page,
        newMember,
    }) => {
        const leaver = await newMember()
        const guest = await newMember('guest')
        await page.setViewportSize(viewport)
        let isMember = true
        await page.route(ONE_USER, async route => {
            if (!isDelete(route) || !isDryRun(route)) return route.fallback()
            // The first person is an owner and the second a member, who cannot own a rule of the organization
            isMember = !isMember
            const packages = {
                core: isMember
                    ? { orgRulesMoved: 0, orgRulesOff: 2, orgRulesNotMoved: 2 }
                    : { orgRulesMoved: 2, orgRulesOff: 0, orgRulesNotMoved: 0 },
                widgets: { keysHandedOver: 3, draftsClosed: 0 },
            }
            const reassigned = { 'widgets/parts.owner': 4 }
            await route.fulfill({ json: { reassigned, packages, dryRun: true } })
        })
        await login(page)
        await openRemoval(page, leaver.email)
        await page.getByTestId('work-give').click()
        await nameField(page).fill(NAME)
        await expect(confirmButton(page)).toBeDisabled()

        const find = page.getByRole('textbox', { name: 'Find the new owner', exact: true })
        for (const { email } of [leaver, guest]) {
            await find.fill(email)
            await expect(question(page)).toContainText('No person found')
        }
        await find.fill(TEST_USER_EMAIL)
        await page.getByTestId(`heir-${TEST_USER_EMAIL}`).click()
        await expect(page.getByTestId('heir-chosen')).toContainText(TEST_USER_NAME)
        await expect(page.getByTestId('work-of-widgets')).toHaveText(
            'widgetsParts4Keys handed over3'
        )
        await expect(page.getByTestId('work-of-core')).toContainText('that get the new owner2')
        await expect(page.getByTestId('rules-not-moved')).toHaveCount(0)

        await page.getByRole('button', { name: 'Choose another person', exact: true }).click()
        await expect(preview(page)).toHaveCount(0)
        await expect(confirmButton(page)).toBeDisabled()
        await find.fill(TEST_COLLABORATOR_EMAIL)
        await page.getByTestId(`heir-${TEST_COLLABORATOR_EMAIL}`).click()
        await expect(page.getByTestId('rules-not-moved')).toContainText('2 rules')
        await expect(confirmButton(page)).toBeEnabled()

        const sent = page.waitForRequest(request => request.method() === 'DELETE')
        await confirmButton(page).click()
        const { searchParams } = new URL((await sent).url())
        expect([...searchParams.keys()]).toEqual(['transferTo'])
        await expectRemoved(page, leaver.email)
        // The server did the removal and found nothing of what the written count said
        await expect(page.getByText('The work changed after the count.')).toBeVisible()
    })
}

/** The member makes a rule of the organization, in a browser of their own. */
async function makeOrgRule(browser: Browser, account: { email: string; password: string }) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await loginAs(page, account.email, account.password)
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
    await context.close()
}

test('a chosen person who becomes a guest is not chosen any more', async ({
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

    await changeRole(server, heir.id, 'guest')
    await expect(page.getByTestId('heir-chosen')).toHaveCount(0)
    await expect(preview(page)).toHaveCount(0)
    await expect(confirmButton(page)).toBeDisabled()
    await expect(question(page)).toContainText('No person found')

    // The person is in the list again, and the manager must choose again
    await changeRole(server, heir.id, 'admin')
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
    await makeOrgRule(browser, account)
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

    // With no new owner, the manager reads after the removal that the rule went off
    await page.getByTestId('work-keep').click()
    await confirmButton(page).click()
    await expectRemoved(page, email)
    await expect(page.getByText(`1 rule of ${NAME} went off.`)).toBeVisible()
})

test('a dialog that closes with no removal gives the focus back', async ({ page, newMember }) => {
    const { email } = await newMember()
    await login(page)
    await openRemoval(page, email)
    await nameField(page).fill(NAME)
    await question(page).getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.getByTestId('member-remove')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(row(page, email)).toBeFocused()
})

test('a package that refuses tells why, and the member stays', async ({ page, newMember }) => {
    const { email } = await newMember()
    const message = 'This person has the only key. Give the key to another person first.'
    let isRefused = true
    await page.route(ONE_USER, route => {
        if (!isDelete(route) || !isRefused) return route.fallback()
        const detail = { package: 'widgets', reason: 'only_key', message }
        const error = { code: 'offboard_refused', message: 'text of the server', detail }
        return route.fulfill({ status: 409, json: { error } })
    })
    await login(page)
    await openRemoval(page, email)
    await nameField(page).fill(NAME)
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(question(page).getByRole('alert')).toHaveText(message)
    await expect(question(page)).not.toContainText('text of the server')
    await expect(nameField(page)).toBeFocused()

    isRefused = false
    await page.keyboard.press('ControlOrMeta+Enter')
    await expectRemoved(page, email)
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
