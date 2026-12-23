// The name and the email of the signed-in user, and the proof that the server asks for before it changes an email. The
// avatar is in avatar.spec.ts. The link in the mail waits for G27, because no spec can read a mail: email-links.spec.ts
// has the pages that it opens.
import type { Page } from '@playwright/test'
import { changeAnswers } from './changed-answers'
import { addTotp, newUserId } from './harness/accounts'
import { readableStores, recordPage } from './harness/readable'
import { expect, test } from './harness/test'
import { totpCode } from './harness/totp'
import { loginAs, openSettingsItem, openUserMenu, PHONE } from './helpers'

const CHANGE_EMAIL = '/api/auth/email/change/request'
const VERIFY_EMAIL = '/api/auth/email/verify/request'
const UPDATE_NAME = '/api/auth/me'
const REAUTH = '/api/auth/reauth'

type Member = { email: string; password: string }

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const nameField = (page: Page) => page.getByTestId('profile-name')
const emailText = (page: Page) => page.getByTestId('profile-email')
const emailNote = (page: Page) => page.getByTestId('profile-email-note')
const changeEmail = (page: Page) => button(page, 'Change email')
const emailDialog = (page: Page) => page.getByRole('dialog', { name: 'Change email' })
const newEmail = (page: Page) => page.getByTestId('new-email')
const proof = (page: Page) => page.getByRole('dialog', { name: 'Confirm it is you' })
const password = (page: Page) => page.getByTestId('reauth-password')
const confirm = (page: Page) => proof(page).getByRole('button', { name: /^Confirm/ })
const toast = (page: Page) => page.getByTestId('toast-card')

const freshEmail = () => `${newUserId().toLowerCase()}@example.com`

async function openProfile(page: Page, { email, password: secret }: Member): Promise<void> {
    await loginAs(page, email, secret)
    await openSettingsItem(page, 'Profile')
    await expect(nameField(page)).toBeVisible()
}

/**
 * Answers the first request with the refusal that the server gives for an old proof. A sign-in is a proof for 1 minute
 * or more, and a test server has no way to make it older. Each later request goes to the real server, and also each proof.
 * "with a second factor" below has the refusal of the server itself.
 */
async function askForProof(page: Page, path: string): Promise<void> {
    let isFirst = true
    await page.route(`**${path}`, route => {
        if (!isFirst) return route.continue()
        isFirst = false
        const error = { code: 'reauth_required', message: 'text of the server' }
        return route.fulfill({ status: 403, json: { error } })
    })
}

function countRequests(page: Page, path: string) {
    const seen = { count: 0 }
    page.on('request', request => {
        const { pathname } = new URL(request.url())
        if (pathname === path && request.method() !== 'GET') seen.count += 1
    })
    return seen
}

/** Opens the dialog, types an address and sends it. */
async function sendNewEmail(page: Page, email: string): Promise<void> {
    await changeEmail(page).click()
    await expect(newEmail(page)).toBeFocused()
    await newEmail(page).fill(email)
    await newEmail(page).press('Enter')
}

const sentTo = (email: string) => `We sent a link to ${email}. Your email changes when you open it.`

test.describe('the name', () => {
    test('a new name saves on Enter and shows in the User menu', async ({ page, newMember }) => {
        const saves = countRequests(page, UPDATE_NAME)
        await openProfile(page, await newMember())
        await expect(nameField(page)).toHaveValue('New User')
        await nameField(page).fill('Ada Test')
        await nameField(page).press('Enter')
        await openUserMenu(page)
        await expect(page.getByRole('menu').getByText('Ada Test', { exact: true })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('menu')).toBeHidden()
        // Enter saved it, so the field that lost the focus after that sends nothing
        expect(saves.count).toBe(1)

        await page.reload()
        await expect(nameField(page)).toHaveValue('Ada Test')
    })

    test('a new name saves when the user leaves the field', async ({ page, newMember }) => {
        await openProfile(page, await newMember())
        await nameField(page).fill('  Ada Test ')
        await page.getByTestId('avatar-upload').focus()
        // The saved name has no spaces at its ends
        await expect(nameField(page)).toHaveValue('Ada Test')
        await expect(page.getByTestId('avatar-preview')).toHaveText('AT')
    })

    test('two quick changes save in their order', async ({ page, newMember }) => {
        let release = () => {}
        const held = new Promise<void>(resolve => {
            release = resolve
        })
        await openProfile(page, await newMember())
        let requests = 0
        await page.route(`**${UPDATE_NAME}`, async route => {
            if (route.request().method() !== 'PATCH') return route.continue()
            requests += 1
            if (requests === 1) await held
            await route.continue()
        })
        await nameField(page).fill('First Name')
        await nameField(page).press('Enter')
        await expect.poll(() => requests).toBe(1)
        await nameField(page).fill('Second Name')
        await nameField(page).press('Enter')
        release()
        await expect.poll(() => requests).toBe(2)
        await expect(page.getByTestId('avatar-preview')).toHaveText('SN')
        // The answer to the first save does not take the text of the user away
        await expect(nameField(page)).toHaveValue('Second Name')
        await page.reload()
        await expect(nameField(page)).toHaveValue('Second Name')
    })

    test('a name that is not permitted shows why, and is not sent', async ({ page, newMember }) => {
        const saves = countRequests(page, UPDATE_NAME)
        await openProfile(page, await newMember())
        for (const [text, message] of [
            ['   ', 'Enter your name'],
            ['a'.repeat(201), 'Use at most 200 characters'],
            ['Ada\u200bTest', 'The name has a character that is not permitted'],
        ]) {
            await nameField(page).fill(text)
            await nameField(page).press('Enter')
            await expect(page.getByText(message)).toBeVisible()
        }
        expect(saves.count).toBe(0)
        // 200 letters outside the basic plane are 400 units of UTF-16, and the server takes them
        await nameField(page).fill('𝒜'.repeat(200))
        await nameField(page).press('Enter')
        await expect(page.getByText('Use at most 200 characters')).toHaveCount(0)
        await expect.poll(() => saves.count).toBe(1)
    })

    test('a refusal of the server shows at the field', async ({ page, newMember }) => {
        await openProfile(page, await newMember())
        await page.route(`**${UPDATE_NAME}`, route =>
            route.fulfill({
                status: 429,
                json: { error: { code: 'rate_limited', message: 'text of the server' } },
            })
        )
        await nameField(page).fill('Ada Test')
        await nameField(page).press('Enter')
        await expect(page.getByText('Too many attempts.')).toBeVisible()
        await expect(nameField(page)).toHaveValue('Ada Test')
        // The same text can go again
        await page.unroute(`**${UPDATE_NAME}`)
        await nameField(page).press('Enter')
        await expect(page.getByTestId('avatar-preview')).toHaveText('AT')
        await expect(page.getByText('Too many attempts.')).toHaveCount(0)
    })
})

test.describe('the email', () => {
    test('a change asks for the password, and the old email stays', async ({ page, newMember }) => {
        const member = await newMember()
        const email = freshEmail()
        const lines = recordPage(page)
        await openProfile(page, member)
        await expect(emailText(page)).toHaveText(member.email)
        await askForProof(page, CHANGE_EMAIL)
        await sendNewEmail(page, email)

        await expect(password(page)).toBeFocused()
        await password(page).fill('not the password')
        await password(page).press('Enter')
        await expect(proof(page).getByText('That password is not correct.')).toBeVisible()
        await expect(password(page)).toBeFocused()

        await password(page).fill(member.password)
        await confirm(page).click()
        await expect(emailNote(page)).toContainText(sentTo(email))
        await expect(proof(page)).toHaveCount(0)
        await expect(emailDialog(page)).toHaveCount(0)
        await expect(emailText(page)).toHaveText(member.email)
        await expect(changeEmail(page)).toBeFocused()

        const readable = JSON.stringify([await readableStores(page), lines])
        expect(readable).not.toContain(member.password)
        expect(readable).not.toContain('not the password')
    })

    test('a user with a second factor gives the password and a code', async ({
        page,
        server,
        newMember,
    }) => {
        const member = await newMember()
        const email = freshEmail()
        await openProfile(page, member)
        // The session of the page has no second factor, so the server itself refuses its next request with
        // `reauth_required`
        const { secret } = await addTotp(server, member)
        await sendNewEmail(page, email)
        await expect(password(page)).toBeFocused()
        await password(page).fill(member.password)
        const code = page.getByTestId('mfa-code')
        await code.fill('000000')
        await confirm(page).click()
        await expect(proof(page).getByText('That code is not correct.')).toBeVisible()
        await expect(code).toBeFocused()
        // The code of the present time is used
        await code.fill(totpCode(secret, 1))
        await confirm(page).click()
        await expect(emailNote(page)).toContainText(sentTo(email))
    })

    test('a recovery code is a second factor too', async ({ page, server, newMember }) => {
        const member = await newMember()
        const email = freshEmail()
        await openProfile(page, member)
        const { recoveryCodes } = await addTotp(server, member)
        await sendNewEmail(page, email)
        await page.getByTestId('mfa-switch').click()
        await expect(page.getByTestId('mfa-recovery-code')).toBeFocused()
        await password(page).fill(member.password)
        await page.getByTestId('mfa-recovery-code').fill(recoveryCodes[0])
        await page.getByTestId('mfa-recovery-code').press('Enter')
        await expect(emailNote(page)).toContainText(sentTo(email))
    })

    test('a cancelled proof changes nothing and shows no error', async ({ page, newMember }) => {
        const member = await newMember()
        const email = freshEmail()
        const requests = countRequests(page, CHANGE_EMAIL)
        await openProfile(page, member)
        await askForProof(page, CHANGE_EMAIL)
        await sendNewEmail(page, email)
        await password(page).fill('half a passw')
        await page.keyboard.press('Escape')
        await expect(proof(page)).toHaveCount(0)
        // The dialog below stays, with what the user typed, and it can go again
        await expect(newEmail(page)).toHaveValue(email)
        await expect(newEmail(page)).toBeFocused()
        await expect(emailDialog(page).getByRole('alert')).toHaveCount(0)
        await expect(toast(page)).toHaveCount(0)
        expect(requests.count).toBe(1)
        await newEmail(page).press('Enter')
        await expect(emailNote(page)).toContainText(sentTo(email))
    })

    test('a dialog that opens again is empty', async ({ page, newMember }) => {
        await openProfile(page, await newMember())
        await page.route(`**${CHANGE_EMAIL}`, route =>
            route.fulfill({
                status: 403,
                json: { error: { code: 'reauth_required', message: 'text of the server' } },
            })
        )
        await sendNewEmail(page, freshEmail())
        await password(page).fill('secret of the first time')
        await page.keyboard.press('Escape')
        await expect(proof(page)).toHaveCount(0)
        await newEmail(page).press('Enter')
        await expect(password(page)).toHaveValue('')
    })

    test('a server that asks again after a proof gives an error and no loop', async ({
        page,
        newMember,
    }) => {
        const member = await newMember()
        const requests = countRequests(page, CHANGE_EMAIL)
        await openProfile(page, member)
        await page.route(`**${CHANGE_EMAIL}`, route =>
            route.fulfill({
                status: 403,
                json: { error: { code: 'reauth_required', message: 'text of the server' } },
            })
        )
        await sendNewEmail(page, freshEmail())
        await password(page).fill(member.password)
        await password(page).press('Enter')
        await expect(emailDialog(page).getByRole('alert')).toContainText('Sign in again')
        await expect(proof(page)).toHaveCount(0)
        expect(requests.count).toBe(2)
    })

    test('without an answer about the second factor, the server itself asks for the code', async ({
        page,
        server,
        newMember,
    }) => {
        const member = await newMember()
        const email = freshEmail()
        await openProfile(page, member)
        const { secret } = await addTotp(server, member)
        await page.route(`**${UPDATE_NAME}`, route => route.abort())
        await sendNewEmail(page, email)
        await password(page).fill(member.password)
        await password(page).press('Enter')
        await expect(proof(page).getByText('Enter the code from your authenticator')).toBeVisible()
        await expect(page.getByTestId('mfa-code')).toBeFocused()
        await page.getByTestId('mfa-code').fill(totpCode(secret, 1))
        await page.getByTestId('mfa-code').press('Enter')
        await expect(emailNote(page)).toContainText(sentTo(email))
    })

    // No user of a test server signs in with another service, so the answer about the password is changed
    test('a user with no password learns what to do', async ({ page, newMember }) => {
        await openProfile(page, await newMember())
        await askForProof(page, CHANGE_EMAIL)
        await page.route(`**${UPDATE_NAME}`, async route => {
            const response = await route.fetch()
            await route.fulfill({ json: { ...(await response.json()), hasPassword: false } })
        })
        await sendNewEmail(page, freshEmail())
        await expect(page.getByTestId('reauth-no-password')).toContainText('Sign out and sign in')
        await expect(password(page)).toHaveCount(0)
        await proof(page).getByRole('button', { name: 'Close', exact: true }).last().click()
        await expect(newEmail(page)).toBeFocused()
    })

    // The harness makes no user with only a username, so the page gets its own row without the email
    test('a user with no email can add one', async ({ page, newMember }) => {
        const member = await newMember()
        const email = freshEmail()
        await changeAnswers(page, {
            refuse: () => undefined,
            change: answer =>
                JSON.parse(
                    JSON.stringify(answer).replaceAll(`"email":"${member.email}"`, '"email":null')
                ),
        })
        await openProfile(page, member)
        await expect(emailText(page)).toContainText('Your account has no email.')
        await expect(button(page, 'Send a verification mail')).toHaveCount(0)
        await button(page, 'Add email').click()
        await expect(page.getByRole('dialog', { name: 'Add email' })).toBeVisible()
        await newEmail(page).fill(email)
        await newEmail(page).press('Enter')
        await expect(emailNote(page)).toContainText(
            `We sent a link to ${email}. The address becomes your email when you open it.`
        )
    })

    test('the proof stays open while the server checks it', async ({ page, newMember }) => {
        const member = await newMember()
        const email = freshEmail()
        await openProfile(page, member)
        await askForProof(page, CHANGE_EMAIL)
        let release = () => {}
        const held = new Promise<void>(resolve => {
            release = resolve
        })
        await page.route(`**${REAUTH}`, async route => {
            await held
            await route.continue()
        })
        await sendNewEmail(page, email)
        await password(page).fill(member.password)
        await password(page).press('Enter')
        await expect(button(page, 'Cancel').last()).toBeDisabled()
        await page.keyboard.press('Escape')
        await expect(proof(page)).toBeVisible()
        release()
        await expect(emailNote(page)).toContainText(sentTo(email))
    })

    test('an address that is not valid, or is the present one, is not sent', async ({
        page,
        newMember,
    }) => {
        const member = await newMember()
        const requests = countRequests(page, CHANGE_EMAIL)
        await openProfile(page, member)
        await sendNewEmail(page, 'no address')
        await expect(page.getByText('Enter a valid email address')).toBeVisible()
        await newEmail(page).fill(member.email.toUpperCase())
        await newEmail(page).press('Enter')
        await expect(page.getByText('This is your email already')).toBeVisible()
        expect(requests.count).toBe(0)
    })

    test('an address of another account gives the same answer', async ({ page, newMember }) => {
        const [member, other] = [await newMember(), await newMember()]
        await openProfile(page, member)
        await sendNewEmail(page, other.email)
        await expect(emailNote(page)).toContainText(sentTo(other.email))
    })

    test('an email that is not confirmed can get a new mail', async ({ page, newMember }) => {
        const member = await newMember()
        await openProfile(page, member)
        await expect(page.getByTestId('profile-email-state')).toHaveText('Not confirmed yet')
        await button(page, 'Send a verification mail').click()
        await expect(emailNote(page)).toContainText(`We sent a mail to ${member.email}.`)

        await page.route(`**${VERIFY_EMAIL}`, route => route.abort())
        await button(page, 'Send a verification mail').click()
        await expect(toast(page)).toContainText('The server did not answer.')
    })
})

for (const viewport of [PHONE, { width: 667, height: 375 }, { width: 320, height: 568 }]) {
    test(`the two dialogs work on a screen of ${viewport.width}x${viewport.height}`, async ({
        page,
        server,
        newMember,
    }) => {
        const member = await newMember()
        const email = freshEmail()
        await openProfile(page, member)
        const { secret } = await addTotp(server, member)
        await page.setViewportSize(viewport)
        const isWholeAndLarge = async (name: string | RegExp, scope = page.locator('body')) => {
            const target = scope.getByRole('button', { name }).last()
            await expect(target).toBeInViewport({ ratio: 1 })
            expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44)
        }
        await changeEmail(page).scrollIntoViewIfNeeded()
        await isWholeAndLarge('Change email')
        await isWholeAndLarge('Send a verification mail')
        await changeEmail(page).click()
        await isWholeAndLarge(/^Send link/, emailDialog(page))
        await newEmail(page).fill(email)
        await newEmail(page).press('Enter')
        await expect(password(page)).toBeFocused()
        await password(page).fill('not the password')
        await page.getByTestId('mfa-code').fill(totpCode(secret, 1))
        await confirm(page).click()
        await expect(proof(page).getByText('That password is not correct.')).toBeVisible()
        await isWholeAndLarge(/^Confirm/, proof(page))
        await isWholeAndLarge('Cancel', proof(page))
        // A wrong password does not use the code
        await password(page).fill(member.password)
        await confirm(page).click()
        await expect(emailNote(page)).toContainText(sentTo(email))
    })
}
