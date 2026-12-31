import type { Page } from '@playwright/test'
import {
    acceptInvite,
    inviteAsOwner,
    NEW_PASSWORD,
    requireMfa,
    resetLinkAsOwner,
    setPassword,
} from './harness/accounts'
import { readableStores, recordPage } from './harness/readable'
import { expect, test } from './harness/test'
import { totpCode } from './harness/totp'
import {
    appShell,
    clearSession,
    expectSignedInAs,
    login,
    loginAs,
    signInWith,
    signOut,
    TEST_USER_EMAIL,
    TEST_USER_NAME,
    TEST_USER_PASSWORD,
} from './helpers'

const INVALID_LINK = 'This link is no longer valid'

/** "N-XXXXX-XXXXX" */
const RECOVERY_CODE = /\b[A-Z0-9]-[A-Z0-9]{5}-[A-Z0-9]{5}\b/gi

const hashOf = (page: Page) => page.evaluate(() => location.hash)

/** The secrets that a script of the page can read, or that are in `lines`. */
async function secretsIn(page: Page, lines: string[], secrets: string[]): Promise<string[]> {
    const readable = JSON.stringify([await readableStores(page), lines])
    return secrets.filter(secret => readable.includes(secret))
}

// full load: a person opens the invite link from outside the app
test('an invite link signs the new user in, one time', async ({ page, server, browser }) => {
    const { email, path } = await inviteAsOwner(server, 'member')
    await page.goto(path)
    // The token leaves the address, where the history and a copied link would keep it
    await expect.poll(() => hashOf(page)).toBe('')
    await expect(page.getByText(email)).toBeVisible()
    await acceptInvite(page)
    await expectSignedInAs(page, email)

    const again = await browser.newPage()
    await again.goto(`${server.url}${path}`)
    await expect(again.getByText(INVALID_LINK)).toBeVisible()
    await again.close()
})

const DAY_MS = 24 * 60 * 60 * 1000

// full load: the invite link from outside the app, and an empty page between its two loads
test('an expired invite link tells that the link is not valid', async ({
    page,
    startSecondServer,
}) => {
    // A server of its own: the move of the clock ends each session of the server
    const server = await startSecondServer()
    const { path } = await inviteAsOwner(server, 'member')

    // An invite ends after 7 days (`auth.inviteDays`). One day before, the link opens its form
    await server.clock.advance(6 * DAY_MS)
    await page.goto(`${server.url}${path}`)
    await expect(page.getByTestId('password')).toBeVisible()
    // From another page: from the invite page, the same address changes only the part after `#`
    await page.goto('about:blank')
    await server.clock.advance(2 * DAY_MS)
    await page.goto(`${server.url}${path}`)

    // The card, and not the text: the error of a form and of a load has the same words
    await expect(page.getByTestId('invalid-link')).toBeVisible()
    await expect(page.getByTestId('password')).toHaveCount(0)
})

// full load: a signed-in person opens an invite link from outside the app
test('an invite tells the signed-in user when it signs them out', async ({ page, server }) => {
    const { email, path } = await inviteAsOwner(server, 'member')
    await login(page)
    await page.goto(path)
    await expect(page.getByTestId('invite-signs-out')).toHaveText(
        `You are signed in as ${TEST_USER_NAME}. You are signed out of this account when the sign-in to the new one is complete, or when you stop it with “Back to sign in”.`
    )
    await acceptInvite(page)
    await expectSignedInAs(page, email)
})

// full load: the start address of a second server, and invite links from outside the app. Each load of the start
// address also shows which session the browser kept
test('an invite signs the user out only at the end of the sign-in, or with "Back to sign in"', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const left = await inviteAsOwner(server, 'member')
    const stopped = await inviteAsOwner(server, 'member')
    await page.goto(server.url)
    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await expect(appShell(page)).toBeVisible()
    await requireMfa(server)

    await page.goto(`${server.url}${left.path}`)
    await acceptInvite(page)
    await expect(page.getByTestId('enroll-step')).toBeVisible()
    await page.goto(server.url)
    await expectSignedInAs(page, TEST_USER_EMAIL)

    await page.goto(`${server.url}${stopped.path}`)
    await acceptInvite(page)
    await page.getByTestId('enroll-back').click()
    await expect(page.getByTestId('identifier')).toBeVisible()
    // The user ended the session, and not the server
    await expect(page.getByTestId('sign-in-notice')).toHaveCount(0)
    await page.goto(server.url)
    await expect(page.getByTestId('identifier')).toBeVisible()
    await expect(appShell(page)).toHaveCount(0)
})

// full load: the test is of an address that a person opens in a tab that shows another link
test('a second link in the same tab opens its own invite', async ({ page, server }) => {
    const first = await inviteAsOwner(server, 'member')
    const second = await inviteAsOwner(server, 'member')
    await page.goto(first.path)
    await expect(page.getByText(first.email)).toBeVisible()
    // Only the part after `#` changes, so the browser loads no page
    await page.goto(second.path)
    await expect(page.getByText(second.email)).toBeVisible()
    await expect.poll(() => hashOf(page)).toBe('')
})

// full load: the test is of the typed address of a page outside the app shell
test('an invite page with no token tells that the link is not valid', async ({ page }) => {
    await page.goto('/a/accept-invite')
    await expect(page.getByText(INVALID_LINK)).toBeVisible()
    await page.getByRole('button', { name: 'Go to sign in' }).click()
    await expect(page.getByTestId('identifier')).toBeVisible()
})

// full load: a person opens the invite link from outside the app
test('a password that is short, or typed in two ways, stays on the form', async ({
    page,
    server,
}) => {
    const { path } = await inviteAsOwner(server, 'member')
    await page.goto(path)
    await page.getByTestId('name').fill('Invited User')
    await setPassword(page, 'Short123')
    await expect(page.getByText('Use at least 12 characters', { exact: true })).toBeVisible()
    await page.getByTestId('password').fill(NEW_PASSWORD)
    await page.getByTestId('password-submit').click()
    await expect(page.getByText('The passwords are not the same', { exact: true })).toBeVisible()
    await expect(appShell(page)).toHaveCount(0)
})

// full load: a person opens the reset link from outside the app
test('a reset link sets a new password', async ({ page, server }) => {
    const { email, path } = await resetLinkAsOwner(server)
    await page.goto(path)
    await expect.poll(() => hashOf(page)).toBe('')
    await setPassword(page, 'Changed1234567!')
    await expect(page.getByTestId('sign-in-notice')).toContainText('Your new password is set')
    await expect(page.getByTestId('sign-in-notice')).toHaveRole('alert')

    await signInWith(page, email, NEW_PASSWORD)
    await expect(page.getByTestId('sign-in-error')).toContainText('Failed to authenticate')
    await clearSession(page)
    await loginAs(page, email, 'Changed1234567!')
})

// full load: a signed-in person opens a reset link from outside the app
test('a reset link signs out a user who is signed in only when the user wants it', async ({
    page,
    server,
}) => {
    const first = await resetLinkAsOwner(server)
    const second = await resetLinkAsOwner(server)
    await login(page)

    await page.goto(first.path)
    await expect(page.getByTestId('reset-signed-in')).toHaveText(
        `You are signed in as ${TEST_USER_NAME}. This link can be for another account.`
    )
    await setPassword(page, 'Changed1234567!')
    await expect(page.getByText('The new password is set', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: `Continue as ${TEST_USER_NAME}` }).click()
    await expectSignedInAs(page, TEST_USER_EMAIL)
    // The message about the new password must not come with a later sign-out
    await signOut(page)
    await expect(page.getByTestId('sign-in-notice')).toHaveCount(0)

    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await expect(appShell(page)).toBeVisible()
    await page.goto(second.path)
    await setPassword(page, 'Changed1234567!')
    await page.getByTestId('password-set-sign-in').click()
    await expect(page.getByTestId('sign-in-notice')).toContainText('Your new password is set')
    await signInWith(page, second.email, 'Changed1234567!')
    await expectSignedInAs(page, second.email)
})

// full load: a person opens the invite link from outside the app
test('a text of the server cannot take the place of the host on the invite page', async ({
    page,
    server,
}) => {
    const { path } = await inviteAsOwner(server, 'member')
    // No server of ours gives such an email. A hostile one can.
    await page.route('**/api/auth/invite/inspect', async route => {
        const response = await route.fetch()
        const email = `a@example.com${'\n'.repeat(40)}bank.example.com \u202e${'x'.repeat(500)}`
        await route.fulfill({ response, json: { ...(await response.json()), email } })
    })
    await page.goto(path)
    const host = page.getByTestId('server-host')
    await expect(host).toHaveText(new URL(server.url).host)
    const account = page.getByTestId('invite-account')
    const text = await account.evaluate(element => element.textContent ?? '')
    expect(text).toMatch(/^a@example\.com bank\.example\.com x+…$/)

    const [hostBox, accountBox] = [await host.boundingBox(), await account.boundingBox()]
    if (hostBox === null || accountBox === null) throw new Error('a line has no place on the page')
    expect(hostBox.y + hostBox.height).toBeLessThanOrEqual(accountBox.y)
    // One line
    expect(accountBox.height).toBeLessThan(30)
})

// full load: a person opens a reset link from outside the app
test('a reset token that the server does not know shows a message', async ({ page }) => {
    await page.goto('/a/reset-password#token=not-a-real-token')
    await setPassword(page, 'Changed1234567!')
    await expect(page.getByTestId('reset-error')).toContainText(INVALID_LINK)
})

/** Asks for a reset mail on the form. The result is all that a person or a script can see of the answer. */
async function askForReset(page: Page, email: string) {
    await page.getByTestId('forgot-password-link').click()
    await page.getByTestId('reset-email').fill(email)
    const answered = page.waitForResponse('**/api/auth/password/reset/request')
    await page.getByTestId('reset-submit').click()
    const response = await answered
    const text = await page.getByTestId('reset-sent').innerText()
    const answer = { status: response.status(), body: await response.text(), text }
    await page.getByTestId('reset-back').click()
    await expect(page.getByTestId('identifier')).toBeVisible()
    return answer
}

test('the sign-in form asks for a reset mail, with the same answer for each address', async ({
    page,
}) => {
    await page.goto('/')
    const unknown = await askForReset(page, 'nobody@example.com')
    const known = await askForReset(page, TEST_USER_EMAIL)
    expect(known).toEqual(unknown)
    expect(known.status).toBeLessThan(300)
    expect(known.text).toContain('If an account exists')
})

// full load: the invite link of a second server, from outside the app
test('a server that requires a second factor sets it up after the invite', async ({
    page,
    startSecondServer,
}) => {
    // A server of its own: the setting is for each user of the server
    const server = await startSecondServer()
    const { path } = await inviteAsOwner(server, 'member')
    await requireMfa(server)
    const lines = recordPage(page)
    await page.goto(`${server.url}${path}`)
    await acceptInvite(page)
    await page.getByTestId('enroll-totp').click()
    const secret = await page.getByTestId('totp-secret').innerText()
    await page.getByTestId('totp-confirm-code').fill(totpCode(secret))
    await page.getByTestId('totp-confirm').click()

    // The codes show one time, so the app waits until the user has them
    await expect(page.getByTestId('recovery-codes')).toBeVisible()
    await expect(appShell(page)).toHaveCount(0)
    const heading = page.getByRole('heading', { name: 'Two-step verification is on', level: 1 })
    await expect(heading).toBeFocused()
    const shown = await page.getByTestId('recovery-codes').innerText()
    const codes = shown.match(RECOVERY_CODE) ?? []
    expect(codes.length).toBeGreaterThan(1)
    const secrets = [NEW_PASSWORD, secret, secret.replaceAll(' ', ''), ...codes]
    expect(await secretsIn(page, lines, secrets)).toEqual([])
    await page.getByTestId('recovery-codes-done').click()
    await expect(appShell(page)).toBeVisible()
    expect(await secretsIn(page, lines, secrets)).toEqual([])
})

// full load: the invite link of a second server, from outside the app
test('the recovery codes also show when the browser cannot save the sign-in', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const { email, path } = await inviteAsOwner(server, 'member')
    await requireMfa(server)
    const lines = recordPage(page)
    await page.goto(`${server.url}${path}`)
    await acceptInvite(page)
    await page.getByTestId('enroll-totp').click()
    const secret = await page.getByTestId('totp-secret').innerText()
    await page.evaluate(() => {
        // Only the next write of the user fails, so the sign-in after it works
        const write = Storage.prototype.setItem
        Storage.prototype.setItem = function (key, value) {
            if (key.startsWith('ferrobase.user.')) {
                Storage.prototype.setItem = write
                throw new Error('the store is full')
            }
            write.call(this, key, value)
        }
    })
    await page.getByTestId('totp-confirm-code').fill(totpCode(secret))
    await page.getByTestId('totp-confirm').click()

    await expect(page.getByTestId('sign-in-again')).toContainText('sign in again')
    const shown = await page.getByTestId('recovery-codes').innerText()
    const codes = shown.match(RECOVERY_CODE) ?? []
    expect(codes.length).toBeGreaterThan(1)
    expect(await secretsIn(page, lines, codes)).toEqual([])
    await page.getByTestId('recovery-codes-done').click()

    // The codes are good for the next sign-in, which opens the app
    await signInWith(page, email, NEW_PASSWORD)
    await page.getByTestId('mfa-switch').click()
    await page.getByTestId('mfa-recovery-code').fill(codes[0] ?? '')
    await page.getByTestId('mfa-recovery-submit').click()
    await expect(appShell(page)).toBeVisible()
    await expect(page.getByTestId('recovery-codes')).toHaveCount(0)
})
