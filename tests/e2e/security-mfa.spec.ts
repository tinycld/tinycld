// The second factor and the app passwords of the own account. Each test has a user of its own: with a second factor, the
// shared users could not sign in with their password alone. The setup that a sign-in requires is in `sign-in.spec.ts`.
import type { Page } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { loseAnswerOf } from './changed-answers'
import { addTotp, type NewMember, newMemberOf, requireMfa } from './harness/accounts'
import { reactStatesWith, readableStores, recordPage } from './harness/readable'
import { expect, test } from './harness/test'
import { totpCode } from './harness/totp'
import {
    appShell,
    layoutSizeOf,
    loginAs,
    openAccountSecurity,
    openSettings,
    PHONE,
    signInWith,
    signOut,
} from './helpers'

const RECOVERY_CODE = /\d-[A-Z0-9]{5}-[A-Z0-9]{5}/gi
const APP_PASSWORD = /^[a-z2-9]{4}(-[a-z2-9]{4}){4}$/

const appPasswords = (page: Page) => page.getByTestId('app-password-row')
const secretText = async (page: Page) =>
    (await page.getByTestId('totp-secret').innerText()).replace(/\s+/g, '')

async function openSecurity(page: Page, { email, password }: NewMember) {
    await loginAs(page, email, password)
    await openAccountSecurity(page)
}

/** After `addTotp`: the code of the present time is used, and the session of the page has no second factor. */
async function giveProof(page: Page, { password }: NewMember, secret: string) {
    await page.getByTestId('reauth-password').fill(password)
    await page.getByTestId('mfa-code').fill(totpCode(secret, 1))
    await page.getByTestId('reauth-submit').click()
}

async function shownCodes(page: Page): Promise<string[]> {
    await expect(page.getByTestId('recovery-codes')).toBeVisible()
    // The form or the dialog before them is gone
    await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeFocused()
    const codes = (await page.getByTestId('recovery-codes').innerText()).match(RECOVERY_CODE) ?? []
    expect(codes).toHaveLength(10)
    return codes
}

/** Sets up the app, and gives the secret and the codes, which are still on the screen. */
async function enrol(page: Page) {
    await page.getByTestId('totp-start').click()
    const secret = await secretText(page)
    expect(secret).toMatch(/^[A-Z2-7]{16,}$/)
    await page.getByTestId('totp-confirm-code').fill(totpCode(secret))
    await page.getByTestId('totp-confirm').click()
    return { secret, codes: await shownCodes(page) }
}

for (const { layout, use } of [
    { layout: 'wide', use: { viewport: { width: 1280, height: 720 } } },
    { layout: 'phone', use: { viewport: PHONE, hasTouch: true } },
]) {
    test.describe(layout, () => {
        test.use(use)

        test('an authenticator app, then a sign-in with a code and with a recovery code', async ({
            page,
            newMember,
        }) => {
            const member = await newMember()
            const lines = recordPage(page)
            await openSecurity(page, member)
            const { secret, codes } = await enrol(page)
            // The secret has no use on the screen now
            await expect.poll(() => reactStatesWith(page, secret)).toBe(0)
            expect(await reactStatesWith(page, codes[0])).toBeGreaterThan(0)
            if (layout === 'phone') {
                for (const testID of ['recovery-codes-copy', 'recovery-codes-done']) {
                    const { height } = await layoutSizeOf(page.getByTestId(testID))
                    expect.soft(height, testID).toBeGreaterThanOrEqual(44)
                }
            }
            await page.getByTestId('recovery-codes-done').click()
            await expect(page.getByTestId('recovery-codes')).toHaveCount(0)
            await expect.poll(() => reactStatesWith(page, codes[0])).toBe(0)
            await expect(page.getByTestId('totp-on')).toContainText('10 recovery codes left')
            const readable = JSON.stringify([await readableStores(page), lines])
            for (const text of [secret, codes[0]]) expect(readable).not.toContain(text)

            await signOut(page)
            await signInWith(page, member.email, member.password)
            await expect(page.getByTestId('mfa-step')).toBeVisible()
            // The code of the present time is used. The form sends itself after the last digit.
            await page.getByTestId('mfa-code').fill(totpCode(secret, 1))
            await expect(appShell(page)).toBeVisible()

            await signOut(page)
            await signInWith(page, member.email, member.password)
            await page.getByTestId('mfa-switch').click()
            await page.getByTestId('mfa-recovery-code').fill(codes[0])
            await page.getByTestId('mfa-recovery-submit').click()
            await expect(appShell(page)).toBeVisible()
            await openAccountSecurity(page)
            await expect(page.getByTestId('totp-on')).toContainText('9 recovery codes left')

            // A recovery code works one time
            await signOut(page)
            await signInWith(page, member.email, member.password)
            await page.getByTestId('mfa-switch').click()
            await page.getByTestId('mfa-recovery-code').fill(codes[0])
            await page.getByTestId('mfa-recovery-submit').click()
            await expect(page.getByTestId('mfa-error')).toBeVisible()
        })

        test('an app password shows one time, and goes away', async ({ page, newMember }) => {
            const member = await newMember()
            const lines = recordPage(page)
            await openSecurity(page, member)
            await askForProof(page, '/api/auth/app-passwords')
            await page.getByTestId('app-password-create').click()
            const name = page.getByPlaceholder('Thunderbird on my laptop')
            await expect(name).toBeFocused()
            await name.fill('   ')
            await page.getByTestId('app-password-send').click()
            await expect(page.getByText('Enter a name')).toBeVisible()
            await name.fill('Thunderbird')
            await page.getByTestId('app-password-send').click()
            await page.getByTestId('reauth-password').fill(member.password)
            await page.getByTestId('reauth-submit').click()

            const value = page.getByTestId('app-password-value')
            await expect(value).toHaveText(APP_PASSWORD)
            // Not `innerText`, which is empty while the dialog fades in
            const secret = (await value.textContent()) ?? ''
            expect(await reactStatesWith(page, secret)).toBeGreaterThan(0)
            await page.getByTestId('app-password-done').click()
            await expect(value).toHaveCount(0)
            await expect.poll(() => reactStatesWith(page, secret)).toBe(0)
            const readable = JSON.stringify([await readableStores(page), lines])
            expect(readable).not.toContain(secret)

            await expect(appPasswords(page)).toHaveCount(1)
            await expect(appPasswords(page)).toContainText('Thunderbird')
            await expect(appPasswords(page)).toContainText('Mail')
            await expect(appPasswords(page)).toContainText('Calendar, contacts and files')
            await appPasswords(page).getByLabel('Revoke Thunderbird').click()
            await page.getByTestId('app-password-revoke').click()
            await expect(appPasswords(page)).toHaveCount(0)
        })
    })
}

test('the setup goes away with the page', async ({ page, newMember }) => {
    await openSecurity(page, await newMember())
    await page.getByTestId('totp-start').click()
    const secret = await secretText(page)
    expect(await reactStatesWith(page, secret)).toBeGreaterThan(0)
    await openSettings(page)
    await expect.poll(() => reactStatesWith(page, secret)).toBe(0)
    await openAccountSecurity(page)
    await expect(page.getByTestId('totp-start')).toBeVisible()
    await expect(page.getByTestId('totp-setup')).toHaveCount(0)
})

test('a wrong code shows its reason, and a cancelled proof keeps the setup', async ({
    page,
    newMember,
}) => {
    await openSecurity(page, await newMember())
    await page.getByTestId('totp-start').click()
    // The button goes away, and the focus goes to the heading of what comes in its place
    await expect(page.getByRole('heading', { name: 'Set up an authenticator app' })).toBeFocused()
    const secret = await secretText(page)
    const code = page.getByTestId('totp-confirm-code')
    const wrong = String((Number(totpCode(secret)) + 1) % 1_000_000).padStart(6, '0')
    await code.fill(wrong)
    await page.getByTestId('totp-confirm').click()
    await expect(page.getByTestId('totp-error')).toContainText('That code is not correct')

    await askForProof(page, '/api/auth/mfa/enrol/confirm')
    await code.fill(totpCode(secret))
    await page.getByTestId('totp-confirm').click()
    await expect(page.getByTestId('reauth-password')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('reauth-password')).toHaveCount(0)
    await expect(page.getByTestId('totp-error')).toHaveCount(0)
    await code.fill(totpCode(secret))
    await page.getByTestId('totp-confirm').click()
    await shownCodes(page)
})

test('too many wrong codes end the setup, and the page tells how to go on', async ({
    page,
    newMember,
}) => {
    await openSecurity(page, await newMember())
    await page.getByTestId('totp-start').click()
    await expect(page.getByTestId('totp-setup')).toBeVisible()
    await page.route('**/api/auth/mfa/enrol/confirm', route =>
        route.fulfill({
            status: 401,
            json: { error: { code: 'pending_expired', message: 'text of the server' } },
        })
    )
    await page.getByTestId('totp-confirm-code').fill('123456')
    await page.getByTestId('totp-confirm').click()
    await expect(page.getByTestId('totp-message')).toContainText('Start again')
    await expect(page.getByTestId('totp-setup')).toHaveCount(0)
    await page.getByTestId('totp-start').click()
    await expect(page.getByTestId('totp-setup')).toBeVisible()
    await expect(page.getByTestId('totp-message')).toHaveCount(0)
})

test('a setup whose answer is lost says that it is on, and how to get the codes', async ({
    page,
    newMember,
}) => {
    await openSecurity(page, await newMember())
    await loseAnswerOf(page, '/api/auth/mfa/enrol/confirm')
    await page.getByTestId('totp-start').click()
    await page.getByTestId('totp-confirm-code').fill(totpCode(await secretText(page)))
    await page.getByTestId('totp-confirm').click()
    const message = page.getByTestId('totp-message')
    await expect(message).toContainText('Two-step verification is on')
    await expect(message).toContainText('recovery codes did not arrive')
    await expect(page.getByTestId('totp-setup')).toHaveCount(0)
    await expect(page.getByTestId('totp-on')).toBeVisible()

    await page.getByTestId('totp-regenerate').click()
    await page.getByTestId('totp-regenerate-confirm').click()
    await shownCodes(page)
    await expect(message).toHaveCount(0)
})

test('new recovery codes whose answer is lost: the page says that the old ones may have stopped', async ({
    page,
    newMember,
}) => {
    await openSecurity(page, await newMember())
    const { codes } = await enrol(page)
    await page.getByTestId('recovery-codes-done').click()
    await loseAnswerOf(page, '/api/auth/mfa/recovery-codes')
    await page.getByTestId('totp-regenerate').click()
    await page.getByTestId('totp-regenerate-confirm').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('alert')).toContainText('old recovery codes may have stopped')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    const message = page.getByTestId('totp-message')
    await expect(message).toContainText('old recovery codes may have stopped')
    await expect(message).toContainText('New recovery codes')

    await page.unroute('**/api/auth/mfa/recovery-codes')
    await page.getByTestId('totp-regenerate').click()
    await page.getByTestId('totp-regenerate-confirm').click()
    expect(await shownCodes(page)).not.toContain(codes[0])
    await expect(message).toHaveCount(0)
})

for (const { step, press } of [
    { step: 'the code again', press: 'totp-confirm' },
    { step: 'Cancel', press: 'totp-cancel' },
]) {
    test(`after a time with no connection, ${step} finds that the setup is on`, async ({
        page,
        newMember,
    }) => {
        await openSecurity(page, await newMember())
        await loseAnswerOf(page, '/api/auth/mfa/enrol/confirm')
        await page.route('**/api/auth/me', route => route.abort())
        await page.getByTestId('totp-start').click()
        const code = totpCode(await secretText(page))
        await page.getByTestId('totp-confirm-code').fill(code)
        await page.getByTestId('totp-confirm').click()
        // Nobody knows yet, so the setup stays
        await expect(page.getByTestId('totp-error')).toBeVisible()
        await expect(page.getByTestId('totp-setup')).toBeVisible()

        await page.unroute('**/api/auth/me')
        await page.unroute('**/api/auth/mfa/enrol/confirm')
        await page.getByTestId(press).click()
        await expect(page.getByTestId('totp-message')).toContainText(
            'recovery codes did not arrive'
        )
        await expect(page.getByTestId('totp-on')).toBeVisible()
        await expect(page.getByTestId('totp-setup')).toHaveCount(0)
    })
}

test('a setup that another device finished meanwhile shows as on', async ({
    page,
    server,
    newMember,
}) => {
    const member = await newMember()
    await openSecurity(page, member)
    await expect(page.getByTestId('totp-start')).toBeVisible()
    const { secret } = await addTotp(server, member)
    await page.getByTestId('totp-start').click()
    await giveProof(page, member, secret)
    await expect(page.getByTestId('totp-message')).toContainText(
        'Two-step verification is on already'
    )
    await expect(page.getByTestId('totp-on')).toBeVisible()
    await expect(page.getByTestId('totp-start')).toHaveCount(0)
})

test('a required second factor cannot go off, and the page says so before it asks for a proof', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const member = await newMemberOf(server)
    await loginAs(page, member.email, member.password, { startAt: server.url })
    await openAccountSecurity(page)
    const { secret } = await addTotp(server, member)
    await page.reload()
    await expect(page.getByTestId('totp-disable')).toBeVisible()
    // The page does not know the new rule yet, so the server refuses, and only after the proof
    await requireMfa(server)
    await page.getByTestId('totp-disable').click()
    await page.getByTestId('totp-disable-confirm').click()
    await giveProof(page, member, secret)
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
        'you cannot turn it off'
    )

    await page.reload()
    await expect(page.getByTestId('totp-on')).toBeVisible()
    await expect(page.getByTestId('totp-required')).toContainText('you cannot turn it off')
    await expect(page.getByTestId('totp-disable')).toHaveCount(0)
    await expect(page.getByTestId('totp-regenerate')).toBeVisible()
})

test('new recovery codes and the removal of the app ask for the second factor', async ({
    page,
    server,
    newMember,
}) => {
    const member = await newMember()
    await openSecurity(page, member)
    // The session of the page has no second factor, so the server itself asks for a proof
    const { secret, recoveryCodes } = await addTotp(server, member)
    await page.reload()
    await expect(page.getByTestId('totp-on')).toContainText('10 recovery codes left')

    await page.getByTestId('totp-regenerate').click()
    await page.getByTestId('totp-regenerate-confirm').click()
    await giveProof(page, member, secret)
    const codes = await shownCodes(page)
    expect(codes).not.toContain(recoveryCodes[0])
    await page.getByTestId('recovery-codes-done').click()

    await askForProof(page, '/api/auth/mfa/disable')
    await page.getByTestId('totp-disable').click()
    await page.getByTestId('totp-disable-confirm').click()
    await page.getByTestId('reauth-password').fill(member.password)
    await page.keyboard.press('Escape')
    // The question stays after a cancelled proof
    await expect(page.getByTestId('reauth-password')).toHaveCount(0)
    await expect(page.getByTestId('totp-disable-confirm')).toBeVisible()
    await page.getByTestId('totp-disable-confirm').click()
    await expect(page.getByTestId('totp-start')).toBeVisible()
    await expect(page.getByTestId('totp-on')).toHaveCount(0)

    await signOut(page)
    await signInWith(page, member.email, member.password)
    await expect(appShell(page)).toBeVisible()
})

test('after a lost answer, the user knows that an app password can be there that nobody saw', async ({
    page,
    newMember,
}) => {
    await openSecurity(page, await newMember())
    await loseAnswerOf(page, '/api/auth/app-passwords')
    await page.getByTestId('app-password-create').click()
    await page.getByPlaceholder('Thunderbird on my laptop').fill('Unseen')
    await page.getByTestId('app-password-send').click()
    const form = page.getByRole('dialog', { name: 'Create an app password' })
    const alert = form.getByRole('alert')
    await expect(alert).toContainText(
        'The answer of the server did not arrive here, or the app cannot read it.'
    )
    await expect(alert).toContainText('Look at your list of app passwords, and revoke it there')
    await form.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(appPasswords(page)).toHaveCount(1)
    await appPasswords(page).getByLabel('Revoke Unseen').click()
    await page.getByTestId('app-password-revoke').click()
    await expect(appPasswords(page)).toHaveCount(0)
})

test('the limit of app passwords has a text', async ({ page, newMember }) => {
    await openSecurity(page, await newMember())
    await page.route('**/api/auth/app-passwords', route =>
        route.fulfill({
            status: 409,
            json: { error: { code: 'app_password_limit', message: 'text of the server' } },
        })
    )
    await page.getByTestId('app-password-create').click()
    await page.getByPlaceholder('Thunderbird on my laptop').fill('One more')
    await page.getByTestId('app-password-send').click()
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('50 app passwords')
})
