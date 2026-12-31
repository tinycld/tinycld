// The name and the email of the signed-in user, and the proof that the server asks for before it changes an email. The
// avatar is in avatar.spec.ts. The link in the mail waits for G27, because no spec can read a mail: email-links.spec.ts
// has the pages that it opens.
import type { Page, Request } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { changeAnswers } from './changed-answers'
import { addTotp, newUserId, renameElsewhere } from './harness/accounts'
import { readableStores, recordPage } from './harness/readable'
import { expect, test } from './harness/test'
import { totpCode } from './harness/totp'
import {
    layoutSizeOf,
    loginAs,
    openSettingsItem,
    openUserMenu,
    PHONE,
    shellUser,
    signInWith,
    signOut,
} from './helpers'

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

function countRequests(page: Page, path: string) {
    const seen = { count: 0 }
    page.on('request', request => {
        const { pathname } = new URL(request.url())
        if (pathname === path && request.method() !== 'GET') seen.count += 1
    })
    return seen
}

const isNameSave = (request: Request) =>
    new URL(request.url()).pathname === UPDATE_NAME && request.method() === 'PATCH'

/** Holds the first save of a name until `release`. `sent` has the name of each save that left the page. */
async function holdFirstName(page: Page) {
    const sent: string[] = []
    let release = () => {}
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    await page.route(`**${UPDATE_NAME}`, async route => {
        if (!isNameSave(route.request())) return route.continue()
        sent.push(route.request().postDataJSON().name)
        if (sent.length === 1) await held
        await route.continue()
    })
    return { sent, release: () => release() }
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
        await openProfile(page, await newMember())
        const { sent, release } = await holdFirstName(page)
        await nameField(page).fill('First Name')
        await nameField(page).press('Enter')
        await expect.poll(() => sent).toEqual(['First Name'])
        await nameField(page).fill('Second Name')
        await nameField(page).press('Enter')
        release()
        await expect.poll(() => sent).toEqual(['First Name', 'Second Name'])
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
        // The name also saves when the user leaves the field. A refusal must not take them back
        await nameField(page).press('Tab')
        await nameField(page).fill('   ')
        await nameField(page).press('Tab')
        await expect(page.getByText('Enter your name')).toBeVisible()
        // The focus of a refused form comes in a later task than its message
        await page.evaluate(
            () =>
                new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        )
        await expect(nameField(page)).not.toBeFocused()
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

    test('a name that waits goes away with its user, and not to the next one', async ({
        page,
        newMember,
    }) => {
        const [first, second] = [await newMember(), await newMember()]
        const { sent, release } = await holdFirstName(page)
        await openProfile(page, first)
        await nameField(page).fill('First Name')
        await nameField(page).press('Enter')
        await expect.poll(() => sent).toEqual(['First Name'])
        await nameField(page).fill('Second Name')
        await nameField(page).press('Enter')

        // The same tab, with no reload: the queue of the first user is still in the memory of the page
        await signOut(page)
        await signInWith(page, second.email, second.password)
        await openSettingsItem(page, 'Profile')
        await expect(nameField(page)).toHaveValue('New User')
        const ended = page.waitForEvent('requestfinished', isNameSave)
        release()
        await ended
        await nameField(page).fill('Own Name')
        await nameField(page).press('Enter')
        await expect(page.getByTestId('avatar-preview')).toHaveText('ON')
        expect(sent).toEqual(['First Name', 'Own Name'])
        await expect(nameField(page)).toHaveValue('Own Name')
    })

    test('a name from another device shows in a field that the user did not change', async ({
        page,
        server,
        newMember,
    }) => {
        const member = await newMember()
        const saves = countRequests(page, UPDATE_NAME)
        await openProfile(page, member)
        await nameField(page).focus()
        await renameElsewhere(server, member, 'Other Name')
        await expect(page.getByTestId('avatar-preview')).toHaveText('ON')
        await expect(nameField(page)).toHaveValue('Other Name')
        await page.getByTestId('avatar-upload').focus()
        // The user typed nothing, so the old text does not go over the new name
        await expect(nameField(page)).toHaveValue('Other Name')
        expect(saves.count).toBe(0)
    })

    test('a name that another device puts back shows, and the saved name does not go again', async ({
        page,
        server,
        newMember,
    }) => {
        const member = await newMember()
        await openProfile(page, member)
        const { sent, release } = await holdFirstName(page)
        const initials = page.getByTestId('avatar-preview')
        await nameField(page).fill('Ada Test')
        await nameField(page).press('Enter')
        await expect.poll(() => sent).toEqual(['Ada Test'])
        // Enter takes the focus away on the web, a moment later. Both changes of the row must come while the field has it.
        await expect(nameField(page)).not.toBeFocused()
        await nameField(page).focus()
        release()
        await expect(initials).toHaveText('AT')
        await renameElsewhere(server, member, 'New User')
        await expect(initials).toHaveText('NU')
        await expect(nameField(page)).toHaveValue('New User')
        await page.getByTestId('avatar-upload').focus()
        await expect(nameField(page)).toHaveValue('New User')
        expect(sent).toEqual(['Ada Test'])
    })

    test('a text of the user stays when another device saves, with a note', async ({
        page,
        server,
        newMember,
    }) => {
        const member = await newMember()
        await openProfile(page, member)
        await nameField(page).fill('Ada Test')
        await renameElsewhere(server, member, 'Other Name')
        await expect(page.getByTestId('avatar-preview')).toHaveText('ON')
        await expect(nameField(page)).toHaveValue('Ada Test')
        await expect(page.getByTestId('profile-name-note')).toContainText('Other Name')
    })

    test('a name that is typed and not saved is saved at a back', async ({ page, newMember }) => {
        await openProfile(page, await newMember())
        await nameField(page).fill(' Ada Test ')
        await page.goBack()
        await expect(page.getByTestId('settings-index')).toBeVisible()
        await openUserMenu(page)
        await expect(page.getByRole('menu').getByText('Ada Test', { exact: true })).toBeVisible()
    })

    test('a name that is not permitted is not sent at a back', async ({ page, newMember }) => {
        const saves = countRequests(page, UPDATE_NAME)
        await openProfile(page, await newMember())
        await nameField(page).fill('  ')
        await page.goBack()
        await expect(page.getByTestId('settings-index')).toBeVisible()
        await openSettingsItem(page, 'Profile')
        await nameField(page).fill('Ada Test')
        await nameField(page).press('Enter')
        await expect(page.getByTestId('avatar-preview')).toHaveText('AT')
        expect(saves.count).toBe(1)
    })
})

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    // The link in the mail waits for G27, and no call of the admin changes an email. So the page gets the new address
    // from the spec, in the event of a real change of the row.
    test(`a new email shows in the shell with no reload, at ${viewport.width} px`, async ({
        page,
        newMember,
    }) => {
        const member = await newMember()
        const email = freshEmail()
        let isChanged = false
        await changeAnswers(page, {
            refuse: () => undefined,
            change: answer => {
                if (!isChanged) return answer
                return JSON.parse(JSON.stringify(answer).replaceAll(member.email, email))
            },
        })
        await page.setViewportSize(viewport)
        await openProfile(page, member)
        isChanged = true
        await nameField(page).fill('Ada Test')
        await nameField(page).press('Enter')
        await expect(emailText(page)).toHaveText(email)

        const menu = viewport === PHONE ? page.getByTestId('more-drawer') : page.getByRole('menu')
        await openUserMenu(page)
        await expect(menu.getByText(email)).toBeVisible()
        await expect(menu.getByText('Ada Test', { exact: true })).toBeVisible()
        await menu.getByText('Settings', { exact: true }).click()
        await expect(shellUser(page)).toHaveText(email)
        await expect(page.getByText(member.email)).toHaveCount(0)
    })
}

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

    test('the proof stays as it is while the server checks it', async ({
        page,
        server,
        newMember,
    }) => {
        const member = await newMember()
        const email = freshEmail()
        await openProfile(page, member)
        const { secret } = await addTotp(server, member)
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
        await page.getByTestId('mfa-code').fill(totpCode(secret, 1))
        await password(page).press('Enter')
        await expect(button(page, 'Cancel').last()).toBeDisabled()
        await expect(page.getByTestId('mfa-switch')).toBeDisabled()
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

test.describe('on a touch screen', () => {
    test.use({ hasTouch: true })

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
                expect((await layoutSizeOf(target)).height).toBeGreaterThanOrEqual(44)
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
            // The fields scroll on a low screen
            await page.getByTestId('mfa-switch').scrollIntoViewIfNeeded()
            await isWholeAndLarge('Use a recovery code', proof(page))
            // A wrong password does not use the code
            await password(page).fill(member.password)
            await confirm(page).click()
            await expect(emailNote(page)).toContainText(sentTo(email))
        })
    }
})
