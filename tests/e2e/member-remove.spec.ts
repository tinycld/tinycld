// A manager removes a member for ever. `offboard.test.ts` of core has what the server does with the work, and
// `org-roles.test.ts` who can do it. No package is in this app, so the counts of a package and its refusal are answers that
// the spec writes: they have the form that `offboard.test.ts` gets from the server.
import type { Page, Route } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { expect, test } from './harness/test'
import {
    login,
    loginAs,
    openMembers,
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
        await page.route(ONE_USER, async route => {
            if (!isDelete(route) || !isDryRun(route)) return route.fallback()
            const packages = {
                core: { orgRulesMoved: 0, orgRulesNotMoved: 2, personalRulesOff: 1 },
                widgets: { keysMoved: 3, draftsClosed: 9 },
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
        await expect(page.getByTestId('moved-widgets')).toHaveText('widgets7')
        await expect(page.getByTestId('moved-core')).toHaveCount(0)
        await expect(page.getByTestId('rules-not-moved')).toContainText('2 rules')

        await page.getByRole('button', { name: 'Choose another person', exact: true }).click()
        await expect(preview(page)).toHaveCount(0)
        await expect(confirmButton(page)).toBeDisabled()
        await find.fill(TEST_COLLABORATOR_EMAIL)
        await page.getByTestId(`heir-${TEST_COLLABORATOR_EMAIL}`).click()
        await expect(page.getByTestId('moved-widgets')).toBeVisible()
        await expect(confirmButton(page)).toBeEnabled()

        const sent = page.waitForRequest(request => request.method() === 'DELETE')
        await confirmButton(page).click()
        const { searchParams } = new URL((await sent).url())
        expect([...searchParams.keys()]).toEqual(['transferTo'])
        await expectRemoved(page, leaver.email)
    })
}

test('the server counts the work, and a count that failed keeps the button off', async ({
    page,
    newMember,
}) => {
    const { email } = await newMember()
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
    await expect(preview(page)).toContainText('owns no work')
    await expect(confirmButton(page)).toBeEnabled()

    // The dry run changed nothing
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
    await expect(question(page).getByRole('alert')).toContainText(`${NAME} is still a member`)

    // Now the server does the work, and only its answer is lost
    isSent = true
    await confirmButton(page).click()
    await expectRemoved(page, email)
})
