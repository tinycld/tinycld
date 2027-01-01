// The drawer of a member: what a manager does with the account of another person. `org-roles.test.ts` covers which roles the
// server permits, `members.spec.ts` the list, and `invite-flow.spec.ts` the invites. The mail of a reset link waits for G27.
// The access to a package uses the fixture packages: `use-package-access.test.ts` has the data.
import type { Browser, Page } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import {
    addTotp,
    disableUser,
    type Invite,
    inviteAsOwner,
    type NewMember,
    newMemberOf,
    ownerOf,
    setPassword,
} from './harness/accounts'
import { withSettings } from './harness/operator-settings'
import { reactStatesWith, readableStores, recordPage } from './harness/readable'
import { expect, type TestServer, test } from './harness/test'
import { watchSaves } from './held-writes'
import {
    appShell,
    expectSignedInAs,
    findMember,
    login,
    loginAs,
    memberRow,
    openAccountSecurity,
    openMembers,
    openSettings,
    openSettingsItem,
    PHONE,
    settingsLink,
    signInWith,
    TEST_USER_EMAIL,
    TEST_USER_NAME,
} from './helpers'
import { addNote, addNotes, notesOf, typeNote } from './note-stub'
import { watchErrors } from './web-forms-helpers'

type Account = Pick<NewMember, 'email' | 'password'>

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const role = (page: Page, name: string) => page.getByTestId(`role-option-${name}`)
const membersLink = (page: Page) => settingsLink(page, 'Members')
const mfaStatus = (page: Page) => page.getByTestId('member-mfa-status')
const linkUrl = (page: Page) => page.getByTestId('reset-link-url')
const proof = (page: Page) => page.getByRole('dialog', { name: 'Confirm it is you' })
const toast = (page: Page) => page.getByTestId('toast-card')

/** Opens the drawer of a person in the open list. */
async function openMember(page: Page, email: string, name = 'New User') {
    // The drawer of another person can have the same name, and it stays while it slides out
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await (await findMember(page, email)).click()
    const drawer = dialog(page, name)
    await expect(drawer).toContainText(email)
    return drawer
}

/** A browser of its own, signed in as `account`. */
async function openAs(browser: Browser, { email, password }: Account, startAt = '/') {
    const context = await browser.newContext()
    const page = await context.newPage()
    await loginAs(page, email, password, { startAt })
    return { page, close: () => context.close() }
}

/** The path of the page of the app for the link on the screen. */
async function shownResetPath(page: Page) {
    await expect(linkUrl(page)).toBeVisible()
    return `/a/reset-password${new URL((await linkUrl(page).textContent()) ?? '').hash}`
}

for (const { layout, viewport } of [
    { layout: 'wide', viewport: { width: 1280, height: 720 } },
    { layout: 'phone', viewport: PHONE },
]) {
    test(`an owner makes a member an admin, and the open page of the member follows, ${layout}`, async ({
        page,
        browser,
        newMember,
    }) => {
        const account = await newMember()
        const member = await openAs(browser, account)
        await openSettings(member.page)
        await expect(membersLink(member.page)).toHaveCount(0)

        await page.setViewportSize(viewport)
        await login(page)
        await openMembers(page)
        const drawer = await openMember(page, account.email)
        await expect(role(page, 'member')).toBeChecked()
        await expect(role(page, 'owner')).toHaveCount(0)
        await role(page, 'admin').click()
        await expect(role(page, 'admin')).toBeChecked()
        await expect(membersLink(member.page)).toBeVisible()

        // A guest is in no group, so the app asks first. The person has joined, so it says nothing about a link
        await role(page, 'guest').click()
        const confirm = dialog(page, 'Change the role')
        await expect(confirm).toContainText('this person leaves all groups')
        await expect(confirm).not.toContainText('invite link')
        await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(confirm).toHaveCount(0)
        await expect(role(page, 'admin')).toBeChecked()
        await role(page, 'guest').click()
        await confirm.getByRole('button', { name: /^Change role/ }).click()
        await expect(role(page, 'guest')).toBeChecked()
        await expect(membersLink(member.page)).toHaveCount(0)

        // The role moves the person to another place in the list
        await drawer.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(drawer).toHaveCount(0)
        await expect(memberRow(page, account.email)).toContainText('Guest')
        await expect(memberRow(page, account.email)).toBeFocused()
        await member.close()
    })

    test(`a reset link lets a member choose a new password, ${layout}`, async ({
        page,
        browser,
        newMember,
    }) => {
        const account = await newMember()
        const member = await openAs(browser, account)
        await page.setViewportSize(viewport)
        const lines = recordPage(page)
        await login(page)
        await openMembers(page)
        const drawer = await openMember(page, account.email)
        await askForProof(page, '/api/auth/admin/users/*/password-reset')
        await page.getByTestId('member-make-reset').click()
        await page.getByTestId('reauth-password').fill('TestUser1234!')
        await page.getByTestId('reauth-submit').click()
        const path = await shownResetPath(page)
        await expect(drawer).toContainText('Works until')
        await expect(drawer).toContainText('app passwords stop')

        const token = path.split('=')[1]
        expect(token.length).toBeGreaterThan(20)
        const readable = [await readableStores(page), lines, page.url()]
        expect(JSON.stringify(readable)).not.toContain(token)
        expect(await reactStatesWith(page, token)).toBeGreaterThan(0)
        await drawer.getByRole('button', { name: 'Close', exact: true }).click()
        await expect.poll(() => reactStatesWith(page, token)).toBe(0)

        const context = await browser.newContext()
        const fresh = await context.newPage()
        // full load: the member opens the reset link in a browser with no session
        await fresh.goto(path)
        await setPassword(fresh, 'ChosenByMember123!')
        // The sessions of the member end with the old password
        await expect(member.page.getByTestId('identifier')).toBeVisible()
        await signInWith(member.page, account.email, account.password)
        await expect(member.page.getByText('Failed to authenticate.')).toBeVisible()
        await signInWith(member.page, account.email, 'ChosenByMember123!')
        await expect(appShell(member.page)).toBeVisible()
        await context.close()
        await member.close()
    })
}

test('a disabled member cannot sign in, an enabled one can', async ({
    page,
    browser,
    newMember,
}) => {
    const account = await newMember()
    const member = await openAs(browser, account)
    await login(page)
    await openMembers(page)
    const drawer = await openMember(page, account.email)

    await page.getByTestId('member-disable').click()
    const confirm = dialog(page, 'Disable the account')
    await expect(confirm).toContainText('signed out at once')
    await expect(confirm).toContainText('stay')
    await expect(confirm).toContainText(
        'The share links of this person do not work while the account is disabled.'
    )
    await expect(role(page, 'guest')).toContainText(
        'The share links of this person do not work while the person is a guest.'
    )
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.getByTestId('member-disable')).toBeFocused()
    await expect(appShell(member.page)).toBeVisible()

    await page.getByTestId('member-disable').click()
    await confirm.getByRole('button', { name: /^Disable/ }).click()
    await expect(drawer).toContainText('Disabled')
    await expect(drawer).toContainText('the share links of this person also work again.')
    await expect(page.getByTestId('member-enable')).toBeFocused()
    await expect(page.getByTestId('member-disable')).toHaveCount(0)
    await expect(page.getByTestId('member-send-reset')).toHaveCount(0)
    await expect(member.page.getByTestId('identifier')).toBeVisible()
    await signInWith(member.page, account.email, account.password)
    await expect(member.page.getByText('This account is disabled.')).toBeVisible()

    await page.getByTestId('member-enable').click()
    await expect(page.getByTestId('member-disable')).toBeVisible()
    await expect(page.getByTestId('member-send-reset')).toBeVisible()
    await signInWith(member.page, account.email, account.password)
    await expectSignedInAs(member.page, account.email)
    await member.close()
})

test('an admin disables a member, whose open page goes to the sign-in and says why', async ({
    page,
    browser,
    newMember,
}) => {
    const admin = await newMember('admin')
    const account = await newMember()
    const member = await openAs(browser, account)
    await openAccountSecurity(member.page)
    const errors = watchErrors(member.page)
    await loginAs(page, admin.email, admin.password)
    await openMembers(page)
    const drawer = await openMember(page, account.email)

    await page.getByTestId('member-disable').click()
    await dialog(page, 'Disable the account')
        .getByRole('button', { name: /^Disable/ })
        .click()
    await expect(drawer).toContainText('Disabled')

    await expect(member.page.getByTestId('identifier')).toBeVisible()
    const notice = member.page.getByTestId('sign-in-notice')
    await expect(notice).toHaveRole('alert')
    await expect(notice).toContainText('Your session ended')
    await expect(notice).toContainText('an administrator can have disabled or removed your account')
    expect(errors).toEqual([])
    await member.close()
})

test('a cancelled proof makes no link and shows no error', async ({ page, newMember }) => {
    const account = await newMember()
    await login(page)
    await openMembers(page)
    await openMember(page, account.email)
    await askForProof(page, '/api/auth/admin/users/*/password-reset')
    await page.getByTestId('member-make-reset').click()
    await expect(proof(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(proof(page)).toHaveCount(0)
    await expect(page.getByTestId('member-make-reset')).toBeFocused()
    await expect(linkUrl(page)).toHaveCount(0)
    await expect(toast(page)).toHaveCount(0)
    await page.getByTestId('member-make-reset').click()
    await expect(linkUrl(page)).toBeVisible()
})

test('a reset link goes to another address, after a proof', async ({ page, newMember }) => {
    const account = await newMember()
    await login(page)
    await openMembers(page)
    await openMember(page, account.email)
    await askForProof(page, '/api/auth/admin/users/*/password-reset')
    await page.getByTestId('member-send-reset').click()
    const form = dialog(page, 'Email a reset link')
    await expect(page.getByTestId('reset-link-email')).toHaveValue(account.email)
    await expect(page.getByTestId('reset-link-email')).toBeFocused()
    await page.getByTestId('reset-link-email').fill('no address')
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(form.getByText('Enter a valid email address', { exact: true })).toBeVisible()

    const request = page.waitForRequest(
        sent => sent.url().endsWith('/password-reset') && sent.method() === 'POST'
    )
    await page.getByTestId('reset-link-email').fill('home@example.com')
    await page.keyboard.press('ControlOrMeta+Enter')
    expect((await request).postDataJSON()).toEqual({ sendMail: true, sendTo: 'home@example.com' })
    await page.getByTestId('reauth-password').fill('TestUser1234!')
    await page.getByTestId('reauth-submit').click()
    await expect(form).toHaveCount(0)
    await expect(page.getByTestId('reset-link-mailed')).toContainText('home@example.com')
    await expect(linkUrl(page)).toBeVisible()
})

test('the reset of two-step verification signs the member out, and the next sign-in asks for no code', async ({
    page,
    browser,
    server,
    newMember,
}) => {
    const account = await newMember()
    // This page keeps its session when the second factor comes
    const signedIn = await openAs(browser, account)
    await addTotp(server, account)
    await login(page)
    await openMembers(page)
    await openMember(page, account.email)
    await expect(mfaStatus(page)).toHaveText('Two-step verification is on.')
    await page.getByTestId('member-make-reset').click()
    await expect(linkUrl(page)).toBeVisible()
    await page.getByTestId('member-mfa-reset').click()
    const confirm = dialog(page, 'Reset two-step verification')
    await expect(confirm).toContainText('app passwords')
    await expect(confirm).toContainText('A reset link that was sent stops')
    await expect(appShell(signedIn.page)).toBeVisible()
    await confirm.getByRole('button', { name: /^Reset/ }).click()
    await expect(confirm).toHaveCount(0)
    await expect(signedIn.page.getByTestId('identifier')).toBeVisible()
    await signedIn.close()
    await expectEndedLink(page)
    await expect(mfaStatus(page)).toHaveText('Two-step verification is off.')
    await expect(page.getByTestId('member-mfa-reset')).toHaveCount(0)
    // The button that opened the dialog is gone
    await expect(page.getByTestId('member-send-reset')).toBeFocused()

    const member = await openAs(browser, account)
    await expectSignedInAs(member.page, account.email)
    await member.close()
})

/**
 * React Query tells the screen about an answer in a timer of 0 ms. This holds those timers, and gives the function that
 * lets them go.
 */
async function holdAnswersOnScreen(page: Page) {
    const release = await page.evaluateHandle(() => {
        const setTimer = window.setTimeout
        const held: (() => void)[] = []
        const hold = (run: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) =>
            ms ? setTimer(run, ms, ...args) : held.push(() => run(...args))
        window.setTimeout = hold as typeof window.setTimeout
        return () => {
            window.setTimeout = setTimer
            for (const run of held) run()
        }
    })
    return () => release.evaluate(run => run())
}

/** Holds the reset of two-step verification on its way to the server. */
async function holdMfaReset(page: Page) {
    const arrived = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    await page.route('**/api/auth/admin/users/*/mfa-reset', async route => {
        arrived.resolve()
        await released.promise
        await route.continue()
    })
    return { arrived: arrived.promise, release: released.resolve }
}

test('the focus after the reset of two-step verification goes to a button that stays', async ({
    page,
    server,
    newMember,
}) => {
    const account = await newMember()
    await addTotp(server, account)
    await login(page)
    await openMembers(page)
    await openMember(page, account.email)
    const reset = page.getByTestId('member-mfa-reset')
    const confirm = dialog(page, 'Reset two-step verification')
    await reset.click()
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(confirm).toHaveCount(0)
    await expect(reset).toBeFocused()

    await reset.click()
    await expect(confirm).toBeVisible()
    const showAnswers = await holdAnswersOnScreen(page)
    await confirm.getByRole('button', { name: /^Reset/ }).click()
    await expect(confirm).toHaveCount(0)
    // The dialog closed before the button goes away
    await expect(reset).toBeVisible()
    await showAnswers()
    await expect(reset).toHaveCount(0)
    await expect(page.getByTestId('member-send-reset')).toBeFocused()
})

test('the focus also goes to that button when the reset ends after its dialog closed', async ({
    page,
    server,
    newMember,
}) => {
    const account = await newMember()
    await addTotp(server, account)
    const { arrived, release } = await holdMfaReset(page)
    await login(page)
    await openMembers(page)
    await openMember(page, account.email)
    const reset = page.getByTestId('member-mfa-reset')
    const confirm = dialog(page, 'Reset two-step verification')
    await reset.click()
    await confirm.getByRole('button', { name: /^Reset/ }).click()
    await arrived
    await page.keyboard.press('Escape')
    await expect(confirm).toHaveCount(0)
    await expect(reset).toBeFocused()
    release()
    await expect(reset).toHaveCount(0)
    await expect(page.getByTestId('member-send-reset')).toBeFocused()
})

async function expectEndedLink(page: Page) {
    await expect(linkUrl(page)).toHaveCount(0)
    await expect(page.getByTestId('reset-link-ended')).toContainText('does not work now')
}

/** The server gives three links in an hour for one address, and the invite of `newMember` is the first. */
async function makeResetLink(page: Page) {
    await page.getByTestId('member-make-reset').click()
    await expect(linkUrl(page)).toBeVisible()
    await expect(page.getByTestId('reset-link-ended')).toHaveCount(0)
}

test('a sign-out and a new role take the reset link off the screen', async ({
    page,
    newMember,
}) => {
    const account = await newMember()
    await login(page)
    await openMembers(page)
    await openMember(page, account.email)

    await makeResetLink(page)
    await page.getByTestId('member-sign-out').click()
    const signOut = dialog(page, 'Sign out everywhere')
    await expect(signOut).toContainText('A reset link that was sent stops')
    await signOut.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(linkUrl(page)).toBeVisible()
    await page.getByTestId('member-sign-out').click()
    await signOut.getByRole('button', { name: /^Sign out/ }).click()
    await expectEndedLink(page)

    await makeResetLink(page)
    await role(page, 'guest').click()
    await dialog(page, 'Change the role')
        .getByRole('button', { name: /^Change role/ })
        .click()
    await expect(role(page, 'guest')).toBeChecked()
    await expectEndedLink(page)
    // The first role does not bring the link back
    await role(page, 'member').click()
    await expect(role(page, 'member')).toBeChecked()
    await expectEndedLink(page)
})

test('a reset link does not come back after a disable and an enable', async ({
    page,
    newMember,
}) => {
    const account = await newMember()
    await login(page)
    await openMembers(page)
    await openMember(page, account.email)
    await makeResetLink(page)
    await page.getByTestId('member-disable').click()
    const disable = dialog(page, 'Disable the account')
    await expect(disable).toContainText('A reset link that was sent stops')
    await disable.getByRole('button', { name: /^Disable/ }).click()
    await page.getByTestId('member-enable').click()
    await expect(page.getByTestId('member-make-reset')).toBeVisible()
    await expect(linkUrl(page)).toHaveCount(0)
})

test('a reset that ends after its dialog closed also takes the link away', async ({
    page,
    server,
    newMember,
}) => {
    const account = await newMember()
    await addTotp(server, account)
    const { arrived, release } = await holdMfaReset(page)
    await login(page)
    await openMembers(page)
    await openMember(page, account.email)
    await makeResetLink(page)
    await page.getByTestId('member-mfa-reset').click()
    const confirm = dialog(page, 'Reset two-step verification')
    await confirm.getByRole('button', { name: /^Reset/ }).click()
    await arrived
    await page.keyboard.press('Escape')
    await expect(confirm).toHaveCount(0)
    await page.getByTestId('member-send-reset').click()
    await expect(page.getByTestId('reset-link-email')).toBeFocused()
    release()
    await expectEndedLink(page)
    await expect(page.getByTestId('reset-link-email')).toBeVisible()
})

/** What another manager does with the account of an invited person, who has no name. */
// raw write: the test is of an open drawer when the account changes elsewhere, not of how the other manager changes it
async function changeElsewhere(
    server: TestServer,
    { id }: Pick<Invite, 'id'>,
    patch: { role: string }
) {
    await (await ownerOf(server)).admin.update(id, patch)
}

test('a role change asks first when it is not known if the person joined', async ({
    page,
    server,
}) => {
    const invite = await inviteAsOwner(server, 'member')
    await disableUser(server, invite.id)
    let isRefused = false
    await page.route('**/api/auth/admin/users?*', route =>
        isRefused ? route.abort() : route.fallback()
    )
    await login(page)
    await openMembers(page)
    await openMember(page, invite.email, invite.email)
    await expect(page.getByTestId('member-enable')).toBeVisible()
    // The last answer says "disabled", so the state after the enable is not known
    isRefused = true
    await page.getByTestId('member-enable').click()
    await expect(page.getByTestId('member-disable')).toBeVisible()
    await role(page, 'guest').click()
    const confirm = dialog(page, 'Change the role')
    await expect(confirm).toContainText('did not join yet')
    await expect(confirm).toContainText('leaves all groups')
    await expect(role(page, 'member')).toBeChecked()
    await confirm.getByRole('button', { name: /^Change role/ }).click()
    await expect(role(page, 'guest')).toBeChecked()
})

test('a question about a role does not come back by itself', async ({
    page,
    server,
    newMember,
}) => {
    const invite = await inviteAsOwner(server, 'member')
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password)
    await openMembers(page)
    const drawer = await openMember(page, invite.email, invite.email)
    await role(page, 'guest').click()
    const confirm = dialog(page, 'Change the role')
    await expect(confirm).toBeVisible()
    await changeElsewhere(server, invite, { role: 'admin' })
    await expect(drawer).toContainText('does not permit changes')
    await expect(confirm).toHaveCount(0)
    await changeElsewhere(server, invite, { role: 'member' })
    await expect(role(page, 'member')).toBeChecked()
    await expect(confirm).toHaveCount(0)

    await page.getByTestId('member-disable').click()
    const disable = dialog(page, 'Disable the account')
    await expect(disable).toBeVisible()
    await changeElsewhere(server, invite, { role: 'admin' })
    await expect(drawer).toContainText('does not permit changes')
    await changeElsewhere(server, invite, { role: 'member' })
    await expect(page.getByTestId('member-disable')).toBeVisible()
    await expect(disable).toHaveCount(0)
})

test('a change by another manager keeps the address in an open form', async ({ page, server }) => {
    const invite = await inviteAsOwner(server, 'member')
    await login(page)
    await openMembers(page)
    await openMember(page, invite.email, invite.email)
    await button(page, 'Make a new link').click()
    await expect(page.getByTestId('invite-link-url')).toBeVisible()
    await button(page, 'Email a new link').click()
    await page.getByTestId('invite-link-email').fill('home@example.com')
    await changeElsewhere(server, invite, { role: 'guest' })
    await expect(page.getByTestId('invite-link-url')).toHaveCount(0)
    await expect(page.getByTestId('invite-link-email')).toHaveValue('home@example.com')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('invite-link-status')).toContainText('does not work now')
})

test('a failed read never shows an old state of two-step verification', async ({
    page,
    newMember,
}) => {
    const { email } = await newMember()
    let isRefused = false
    await page.route('**/api/auth/admin/users?*', route =>
        isRefused ? route.abort() : route.fallback()
    )
    await login(page)
    await openMembers(page)
    await openMember(page, email)
    await expect(mfaStatus(page)).toHaveText('Two-step verification is off.')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    isRefused = true
    await openMember(page, email)
    const unknown = page.getByTestId('member-mfa-unknown')
    await expect(unknown).toContainText('did not load')
    await expect(mfaStatus(page)).toHaveCount(0)
    isRefused = false
    await unknown.getByRole('button', { name: 'Try again' }).click()
    await expect(mfaStatus(page)).toHaveText('Two-step verification is off.')
    await expect(unknown).toHaveCount(0)
})

test('without a network, the roles are off and the drawer says why', async ({
    page,
    context,
    newMember,
}) => {
    const { email } = await newMember()
    await login(page)
    await openMembers(page)
    await openMember(page, email)
    const reason = page.getByTestId('role-unavailable')
    await expect(role(page, 'guest')).toBeEnabled()
    await expect(reason).toHaveCount(0)
    await context.setOffline(true)
    await expect(role(page, 'guest')).toBeDisabled()
    await expect(role(page, 'guest')).toHaveCSS('opacity', '0.6')
    await expect(reason).toContainText("You're offline")
    await context.setOffline(false)
    await expect(role(page, 'guest')).toBeEnabled()
    await expect(reason).toHaveCount(0)
})

test('a sign-out everywhere ends the open page of the member', async ({
    page,
    browser,
    newMember,
}) => {
    const account = await newMember()
    const member = await openAs(browser, account)
    await login(page)
    await openMembers(page)
    await openMember(page, account.email)
    await page.getByTestId('member-sign-out').click()
    const confirm = dialog(page, 'Sign out everywhere')
    await confirm.getByRole('button', { name: /^Sign out/ }).click()
    await expect(page.getByTestId('member-signed-out')).toBeVisible()
    await expect(member.page.getByTestId('identifier')).toBeVisible()
    await signInWith(member.page, account.email, account.password)
    await expect(appShell(member.page)).toBeVisible()
    await member.close()
})

test('without the state of the account, the drawer shows no action and a way to try again', async ({
    page,
    newMember,
}) => {
    const { email } = await newMember()
    let isRefused = true
    await page.route('**/api/auth/admin/users?*', route =>
        isRefused ? route.abort() : route.fallback()
    )
    await login(page)
    await openMembers(page)
    await openMember(page, email)
    const failure = page.getByTestId('member-actions-failure')
    await expect(failure.getByRole('alert')).toContainText('did not load')
    await expectNoAction(page)
    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByTestId('member-disable')).toBeVisible()
    await expect(failure).toHaveCount(0)
})

async function expectNoAction(page: Page) {
    for (const id of [
        'member-disable',
        'member-enable',
        'member-send-reset',
        'member-make-reset',
        'member-mfa-reset',
        'member-sign-out',
        'member-remove',
    ]) {
        await expect(page.getByTestId(id), id).toHaveCount(0)
    }
    await expect(page.getByTestId(/^role-option-/)).toHaveCount(0)
}

test('an admin sees no action on an owner, and nobody sees one on the own account', async ({
    page,
    newMember,
}) => {
    const { email, password } = await newMember('admin')
    const person = await newMember()
    await loginAs(page, email, password)
    await openMembers(page)
    // The states are here now, so an absent action is not one that still loads
    await openMember(page, person.email)
    await expect(page.getByTestId('member-send-reset')).toBeVisible()
    await page.keyboard.press('Escape')

    const owner = await openMember(page, TEST_USER_EMAIL, TEST_USER_NAME)
    await expect(owner).toContainText('Your role does not permit changes to this account.')
    await expectNoAction(page)
    await page.keyboard.press('Escape')

    const own = await openMember(page, email)
    await expect(own).toContainText('This is your account.')
    await expectNoAction(page)
})

test('the controls go away with a role that changes while the drawer is open', async ({
    page,
    browser,
    newMember,
}) => {
    const manager = await newMember('admin')
    const [first, second] = [await newMember(), await newMember()]
    const admin = await openAs(browser, manager)
    await openMembers(admin.page)
    await openMember(admin.page, first.email)
    await expect(role(admin.page, 'guest')).toBeVisible()

    // The person gets the role of the admin
    await login(page)
    await openMembers(page)
    await openMember(page, first.email)
    await role(page, 'admin').click()
    await expect(role(page, 'admin')).toBeChecked()
    await expect(dialog(admin.page, 'New User')).toContainText('does not permit changes')
    await expectNoAction(admin.page)
    await page.keyboard.press('Escape')
    await admin.page.keyboard.press('Escape')

    // The admin loses the own role, with a question open
    await openMember(admin.page, second.email)
    await admin.page.getByTestId('member-disable').click()
    await expect(dialog(admin.page, 'Disable the account')).toBeVisible()
    await openMember(page, manager.email)
    await role(page, 'member').click()
    await expect(admin.page.getByText('Only an owner or admin can change this.')).toBeVisible()
    await expect(admin.page.getByRole('dialog')).toHaveCount(0)
    await admin.close()
})

test('a refused change shows why, and the role stays', async ({ page, newMember }) => {
    const account = await newMember()
    // Another manager can make the change impossible a moment before
    await page.route('**/api/auth/admin/users/*', route =>
        route.request().method() === 'PATCH'
            ? route.fulfill({
                  status: 403,
                  json: { error: { code: 'forbidden', message: 'text of the server' } },
              })
            : route.fallback()
    )
    await login(page)
    await openMembers(page)
    await openMember(page, account.email)
    await role(page, 'admin').click()
    await expect(toast(page)).toContainText('Your role does not permit this change.')
    await expect(role(page, 'member')).toBeChecked()
    await expect(role(page, 'admin')).toBeEnabled()
})

test('with no free seat, the server refuses a member role for a guest, and an enable', async ({
    browser,
    startSecondServer,
}) => {
    // The seed has three persons
    const server = await withSettings({ FERROBASE_PKG_CORE_MAX_USERS: '4' }, () =>
        startSecondServer()
    )
    const guest = await newMemberOf(server, 'guest')
    const disabled = await newMemberOf(server)
    await disableUser(server, disabled.id)
    await newMemberOf(server)
    const context = await browser.newContext({ baseURL: server.url })
    const page = await context.newPage()
    await login(page)
    await openMembers(page)
    await openMember(page, guest.email)
    await role(page, 'member').click()
    await expect(toast(page)).toContainText(
        'No seat is free: 4 of 4 are in use. To free a seat, disable or remove a person. A guest uses no seat.'
    )
    await expect(role(page, 'guest')).toBeChecked()

    await page.keyboard.press('Escape')
    await openMember(page, disabled.email)
    // The message of the role change can still be on the screen
    const answer = page.waitForResponse(
        response =>
            response.request().method() === 'PATCH' &&
            response.url().endsWith(`/api/auth/admin/users/${disabled.id}`)
    )
    await page.getByTestId('member-enable').click()
    expect((await answer).status()).toBe(402)
    await expect(toast(page).filter({ hasText: 'No seat is free' }).last()).toBeVisible()
    await expect(page.getByTestId('member-enable')).toBeVisible()

    // Nothing makes the check of the server itself fail in a test, so this answer is not real
    await page.route('**/api/auth/admin/users/*', route =>
        route.request().method() === 'PATCH'
            ? route.fulfill({
                  status: 503,
                  json: { error: { code: 'seat_check_failed', message: 'text of the server' } },
              })
            : route.fallback()
    )
    await page.getByTestId('member-enable').click()
    await expect(
        toast(page).filter({ hasText: 'The server could not check if a seat is free.' })
    ).toBeVisible()
    await context.close()
})

// `org-pkgaccess.test.ts` has each write that the server refuses
test('a member with read-only access to an app reads there, and the server refuses a write', async ({
    page,
    browser,
    newMember,
}) => {
    const account = await newMember()
    const member = await openAs(browser, account)
    await addNotes(member.page, ['Before the change'])

    const saves = watchSaves(page)
    await login(page)
    await openMembers(page)
    await openMember(page, account.email)
    const level = (name: string) => page.getByTestId(`package-access-notestub-${name}`)
    await expect(level('default')).toBeChecked()
    await level('readonly').click()
    await expect(level('readonly')).toBeChecked()
    // The radio shows the new level before the server has it
    await expect.poll(() => saves).toHaveLength(1)

    await typeNote(member.page, 'Not permitted')
    await expect(toast(member.page)).toContainText(
        'Your access to the notestub package is read-only.'
    )
    await expect(notesOf(member.page)).toHaveText(['Before the change'])

    // The open page of the member can write again at once
    await level('default').click()
    await expect.poll(() => saves).toHaveLength(2)
    await addNote(member.page, 'Permitted again')
    await expect(notesOf(member.page)).toHaveCount(2)
    await member.close()
})

test('an arrow key only moves in the role and in the access, and Space or Enter saves', async ({
    page,
    newMember,
}) => {
    const { email } = await newMember()
    const saves = watchSaves(page)
    await login(page)
    await openMembers(page)
    const drawer = await openMember(page, email)
    const level = (name: string) => page.getByTestId(`package-access-notestub-${name}`)
    const group = drawer.getByRole('radiogroup', { name: 'Access to Note Stub' })

    await expect(level('default')).toBeChecked()
    await level('default').focus()
    await page.keyboard.press('ArrowRight')
    await expect(level('full')).toBeFocused()
    await page.keyboard.press('End')
    await expect(level('none')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(level('readonly')).toBeFocused()
    // The person did not lose an app on the way
    await expect(level('default')).toBeChecked()
    await page.keyboard.press('Space')
    await expect(level('readonly')).toBeChecked()
    await expect.poll(() => saves).toHaveLength(1)
    expect(saves[0]).toContain('"readonly"')
    await expect(level('readonly')).toBeEnabled()
    await expect(level('readonly')).toBeFocused()

    // The group has one stop for Tab, also with the focus beside the choice
    await page.keyboard.press('ArrowRight')
    await expect(level('none')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(group.locator(':focus')).toHaveCount(0)
    await page.keyboard.press('Tab')
    await expect(level('readonly')).toBeFocused()

    await expect(role(page, 'member')).toBeChecked()
    await role(page, 'member').focus()
    await page.keyboard.press('ArrowDown')
    await expect(role(page, 'guest')).toBeFocused()
    await expect(role(page, 'member')).toBeChecked()
    await page.keyboard.press('Enter')
    await dialog(page, 'Change the role')
        .getByRole('button', { name: /^Change role/ })
        .press('Enter')
    await expect(role(page, 'guest')).toBeChecked()
    await expect(role(page, 'guest')).toBeFocused()
})

test('the drawer shows the groups of the member, and sets the access to an app', async ({
    page,
    newMember,
}) => {
    const account = await newMember()
    const group = `Crew ${account.id.slice(-6)}`
    await login(page)
    await openMembers(page)
    const drawer = await openMember(page, account.email)
    // The apps of an e2e run are the fixture packages
    await expect(drawer.getByRole('radiogroup', { name: 'Access to Shortcut Stub' })).toBeVisible()
    const level = (name: string) => page.getByTestId(`package-access-automationstub-${name}`)
    await expect(level('default')).toHaveText('Default (Full)')
    await expect(level('default')).toBeChecked()
    await level('readonly').click()
    await expect(level('readonly')).toBeChecked()
    await expect(drawer).not.toContainText('Groups')
    await page.keyboard.press('Escape')

    await openSettingsItem(page, 'Groups')
    await button(page, 'New group').click()
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill(group)
    await button(page, 'Save').click()
    await page.getByRole('textbox', { name: 'Add a person', exact: true }).fill(account.email)
    await page.getByTestId(`group-candidate-${account.email}`).getByRole('button').click()
    await expect(page.getByTestId(`group-member-${account.email}`)).toBeVisible()
    await page.keyboard.press('Escape')

    await openMembers(page)
    await openMember(page, account.email)
    await expect(page.getByTestId(`member-group-${group}`)).toBeVisible()
    await expect(level('readonly')).toBeChecked()
})
