// A user deletes the own account. `offboard.test.ts` of core has what the server does with the work. The servers of the
// specs have two owners, and no fixture package keeps a user, so the refusals are answers that the spec writes: they have
// the form that `offboard.test.ts` and `org-roles.test.ts` get from the server.
import type { Page, Route } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { NEW_PASSWORD } from './harness/accounts'
import { readableStores } from './harness/readable'
import { expect, test } from './harness/test'
import {
    appShell,
    login,
    loginAs,
    navigateToPackage,
    openSettingsItem,
    PHONE,
    signInWith,
    signOut,
} from './helpers'
import { serverSwitch } from './server-switch'

const OWN_ACCOUNT = '**/api/auth/me'
const SESSIONS = '**/api/auth/sessions'
const PROBABLY_DELETED =
    'The answer of the server did not arrive. You are signed out, so your account is probably deleted.'

const question = (page: Page) => page.getByTestId('account-delete-dialog')
const emailField = (page: Page) => page.getByTestId('account-delete-email')
const confirmButton = (page: Page) => page.getByTestId('account-delete-confirm')
const notice = (page: Page) => page.getByTestId('sign-in-notice')
const isDelete = (route: Route) => route.request().method() === 'DELETE'

async function openDialog(page: Page) {
    await openSettingsItem(page, 'Account access')
    await page.getByTestId('account-delete').click()
    await expect(emailField(page)).toBeFocused()
}

async function openDelete(page: Page, { email, password }: { email: string; password: string }) {
    await loginAs(page, email, password)
    await openDialog(page)
}

const DRAFT = 'a reply that nobody sent'

/** Writes a reply in a package and waits until the device has its copy. */
async function writeDraft(page: Page) {
    await navigateToPackage(page, 'notestub')
    await page.getByTestId('notestub-reply').click()
    await page.getByRole('textbox', { name: 'Reply', exact: true }).pressSequentially(DRAFT)
    await expect
        .poll(async () => JSON.stringify((await readableStores(page)).local))
        .toContain(DRAFT)
}

for (const { layout, viewport, role } of [
    { layout: 'wide', viewport: { width: 1280, height: 720 }, role: 'member' as const },
    { layout: 'phone', viewport: PHONE, role: 'guest' as const },
]) {
    test(`a ${role} deletes the own account, and nothing of it stays on the device, ${layout}`, async ({
        page,
        newMember,
    }) => {
        const account = await newMember(role)
        await page.setViewportSize(viewport)
        await loginAs(page, account.email, account.password)
        // A guest has no package
        if (role === 'member') await writeDraft(page)
        await openDialog(page)
        await expect(question(page)).toContainText('This is final, also for your work')
        await expect(question(page)).toContainText('Your name and your picture stay')
        await expect(question(page)).toContainText('Your rules go off')
        await page.keyboard.press('Escape')
        await expect(page.getByTestId('account-delete')).toBeFocused()
        await expect(
            page.getByText('Ask an owner or an admin to remove your account')
        ).toBeVisible()

        await page.getByTestId('account-delete').click()
        await emailField(page).fill('another@example.com')
        await expect(confirmButton(page)).toBeDisabled()
        await emailField(page).fill(account.email.toUpperCase())
        await expect(confirmButton(page)).toBeEnabled()
        await askForProof(page, '/api/auth/me')
        await confirmButton(page).click()
        await page.getByTestId('reauth-password').fill(NEW_PASSWORD)
        await page.getByTestId('reauth-submit').click()

        await expect(page.getByTestId('identifier')).toBeVisible()
        await expect(notice(page)).toHaveText('Your account is deleted.')
        await expect(appShell(page)).toHaveCount(0)
        // `resetOnUserChange` keeps the id of the last user beside each store that it emptied, also after a sign-out
        const { local, ...others } = await readableStores(page)
        const content = local.filter(([key]) => !key.endsWith('.owner'))
        const kept = JSON.stringify([content, others])
        expect(kept).not.toContain(account.email)
        expect(kept).not.toContain(account.id)
        expect(kept).not.toContain(DRAFT)

        await signInWith(page, account.email, account.password)
        await expect(page.getByText('Failed to authenticate.')).toBeVisible()
        await page.reload()
        await expect(page.getByTestId('identifier')).toBeVisible()
    })
}

test('an admin and an owner read who can give their work away', async ({ page, newMember }) => {
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password)
    await openSettingsItem(page, 'Account access')
    await expect(page.getByText('Ask an owner to remove your account')).toBeVisible()
    await signOut(page)

    await login(page)
    await openSettingsItem(page, 'Account access')
    await expect(
        page.getByText('Ask the person who manages the server to remove your account')
    ).toBeVisible()
})

for (const { name, error, text } of [
    {
        name: 'the last owner',
        error: { code: 'last_owner', message: 'text of the server' },
        text: 'You are the last owner of the organization.',
    },
    {
        name: 'a person that a package keeps',
        error: {
            code: 'offboard_refused',
            message: 'text of the server',
            detail: {
                package: 'widgets',
                reason: 'only_key',
                message: 'You have the only key. Give the key to another person first.',
            },
        },
        text: 'You have the only key.',
    },
]) {
    test(`${name} reads why the account stays`, async ({ page, newMember }) => {
        const account = await newMember()
        await page.route(OWN_ACCOUNT, route =>
            isDelete(route) ? route.fulfill({ status: 409, json: { error } }) : route.fallback()
        )
        await openDelete(page, account)
        await emailField(page).fill(account.email)
        await page.keyboard.press('ControlOrMeta+Enter')
        await expect(question(page).getByRole('alert')).toContainText(text)
        await expect(question(page)).not.toContainText('text of the server')
        await expect(emailField(page)).toBeFocused()
        await expect(confirmButton(page)).toBeEnabled()
    })
}

test('after a lost answer, the user reads that the account is still there, or that it is probably deleted', async ({
    page,
    newMember,
}) => {
    const account = await newMember()
    let isSent = false
    await page.route(OWN_ACCOUNT, async route => {
        if (!isDelete(route)) return route.fallback()
        if (isSent) await route.fetch()
        return route.abort()
    })
    await openDelete(page, account)
    await emailField(page).fill(account.email)
    await confirmButton(page).click()
    await expect(question(page).getByRole('alert')).toContainText(
        'Your account was still there a moment ago'
    )

    // A sign-out of the user tells nothing about the account
    await page.keyboard.press('Escape')
    await signOut(page)
    await expect(notice(page)).toHaveCount(0)

    // Now the server does the work, and only its answer is lost
    isSent = true
    await signInWith(page, account.email, account.password)
    await openDialog(page)
    await emailField(page).fill(account.email)
    await confirmButton(page).click()
    await expect(notice(page)).toHaveText(PROBABLY_DELETED)
    await expect(appShell(page)).toHaveCount(0)
})

for (const { name, losesRead } of [
    { name: 'the next read of the app', losesRead: false },
    { name: 'a second press', losesRead: true },
]) {
    test(`with the answer and the connection lost, ${name} tells that the account is probably deleted`, async ({
        page,
        newMember,
    }) => {
        const account = await newMember()
        const server = await serverSwitch(page)
        let isLost = false
        // These two go to the server also while the connection is away
        await page.route(OWN_ACCOUNT, async route => {
            if (!isDelete(route) || isLost) return route.continue()
            isLost = true
            // First, so that the server cannot tell the page the end of the session
            await server.start()
            await route.fetch()
            return route.abort()
        })
        await page.route(SESSIONS, route => (losesRead ? route.abort() : route.continue()))
        await openDelete(page, account)
        await emailField(page).fill(account.email)
        await confirmButton(page).click()
        if (losesRead) {
            await expect(question(page).getByRole('alert')).toContainText('it is not known')
            await confirmButton(page).click()
        }
        await expect(notice(page)).toHaveText(PROBABLY_DELETED)
        await expect(page.getByTestId('identifier')).toBeVisible()
    })
}

test('the connection that comes back tells that the account is probably deleted', async ({
    page,
    newMember,
}) => {
    const account = await newMember()
    const server = await serverSwitch(page)
    await page.route(OWN_ACCOUNT, async route => {
        if (!isDelete(route)) return route.fallback()
        await server.start()
        await route.fetch()
        return route.abort()
    })
    await openDelete(page, account)
    await emailField(page).fill(account.email)
    await confirmButton(page).click()
    await expect(question(page).getByRole('alert')).toContainText('it is not known')
    await server.stop()
    await expect(notice(page)).toHaveText(PROBABLY_DELETED)
})
