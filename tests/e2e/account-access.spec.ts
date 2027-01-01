// A user deletes the own account. `offboard.test.ts` of core has what the server does with the work. The servers of the
// specs have two owners, so the refusal of the last one is an answer that the spec writes: it has the form that
// `org-roles.test.ts` gets from the server. The refusal of a package is one of the fixture `notestub`.
import type { Page, Route } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { NEW_PASSWORD } from './harness/accounts'
import { readableStores } from './harness/readable'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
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
import { addNotes, ONLY_KEY } from './note-stub'
import { serverSwitch } from './server-switch'

const OWN_ACCOUNT = '**/api/auth/me'
const SESSIONS = '**/api/auth/sessions'
const PROBABLY_DELETED =
    'The answer of the server did not arrive. You are signed out, so your account is probably deleted.'

const question = (page: Page) => page.getByTestId('account-delete-dialog')
const emailField = (page: Page) => page.getByTestId('account-delete-email')
const confirmButton = (page: Page) => page.getByTestId('account-delete-confirm')
const notice = (page: Page) => page.getByTestId('sign-in-notice')
/** Why the delete did not happen. The count of the drafts can have an alert of its own, when the connection is lost. */
const refusal = (page: Page) =>
    question(page).getByRole('alert').filter({ hasNotText: 'The report drafts are not counted.' })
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
        await expect(question(page)).toContainText('Your rules stop')
        await expect(question(page)).toContainText(
            'Your report drafts that are not shared are deleted.'
        )
        await page.keyboard.press('Escape')
        await expect(page.getByTestId('account-delete')).toBeFocused()
        await expect(
            // Both sentences: the dialog, which can still be there, has only the second one
            page.getByText(
                'Your shared report drafts stay. Your report drafts that are not shared are deleted.'
            )
        ).toBeVisible()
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
        const kept = JSON.stringify(await readableStores(page))
        expect(kept).not.toContain(account.email)
        expect(kept).not.toContain(account.id)
        expect(kept).not.toContain(DRAFT)

        await signInWith(page, account.email, account.password)
        await expect(page.getByText('Failed to authenticate.')).toBeVisible()
        await page.reload()
        await expect(page.getByTestId('identifier')).toBeVisible()
    })
}

test('the dialog says how many report drafts the delete removes', async ({
    page,
    server,
    newMember,
}) => {
    const { email, password } = await newMember()
    const user = await server.signInAs(email)
    // raw write: no screen makes a report yet, so the route of `notestub` does it, as the user
    for (const title of ['First draft', 'Second draft']) {
        const body = JSON.stringify({ title, published: false })
        const { status } = await user.fetch('/api/notestub/reports', { method: 'POST', body })
        expect(status).toBe(200)
    }

    await openDelete(page, { email, password })
    await expect(page.getByTestId('account-delete-drafts')).toHaveText(
        '2 report drafts that are not shared will be deleted.'
    )
})

test('a count of the drafts that failed does not stop the delete of the account', async ({
    page,
    newMember,
}) => {
    const account = await newMember()
    const count = await holdWrites(page, { call: 'core.removalDrafts' })
    await loginAs(page, account.email, account.password)
    count.start()
    await openDialog(page)
    await count.refuse('internal')

    const failure = page.getByTestId('account-delete-drafts-failure')
    await expect(failure).toContainText('The report drafts are not counted.')
    await failure.getByRole('button', { name: 'Count again', exact: true }).click()
    await count.refuse('internal')
    await expect(failure).toContainText('The report drafts are not counted.')

    await emailField(page).fill(account.email)
    await confirmButton(page).click()
    await expect(notice(page)).toHaveText('Your account is deleted.')
})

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

async function expectRefusal(page: Page, email: string, text: string) {
    await emailField(page).fill(email)
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(refusal(page)).toContainText(text)
    await expect(emailField(page)).toBeFocused()
    await expect(confirmButton(page)).toBeEnabled()
}

test('the last owner reads why the account stays', async ({ page, newMember }) => {
    const account = await newMember()
    const error = { code: 'last_owner', message: 'text of the server' }
    await page.route(OWN_ACCOUNT, route =>
        isDelete(route) ? route.fulfill({ status: 409, json: { error } }) : route.fallback()
    )
    await openDelete(page, account)
    await expectRefusal(page, account.email, 'You are the last owner of the organization.')
    await expect(question(page)).not.toContainText('text of the server')
})

test('a person that a package keeps reads why the account stays', async ({ page, newMember }) => {
    const account = await newMember()
    await loginAs(page, account.email, account.password)
    await addNotes(page, [ONLY_KEY])
    await openDialog(page)
    await expectRefusal(page, account.email, 'You have the only key. Give the key to another')
})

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
    await expect(refusal(page)).toContainText('Your account was still there a moment ago')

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
            await expect(refusal(page)).toContainText('it is not known')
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
    // The app waits longer between its tries at each failure, and the test does not
    await page.clock.install()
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
    await expect(refusal(page)).toContainText('it is not known')
    await server.stop()
    // Each step puts the clock past the next try of the app, at most 30 s
    await expect(async () => {
        await page.clock.fastForward(30_000)
        await expect(notice(page)).toHaveText(PROBABLY_DELETED, { timeout: 500 })
    }).toPass()
})
