// A new password for the own account. The proof dialog itself is in `profile.spec.ts`.
import type { Page } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { reactStatesWith, readableStores, recordPage } from './harness/readable'
import { expect, test } from './harness/test'
import {
    appShell,
    layoutSizeOf,
    loginAs,
    openAccountSecurity,
    PHONE,
    signInWith,
    signOut,
} from './helpers'

const CHANGE = '/api/auth/password/change'
const CHANGED_PASSWORD = 'violet harbor 5678'

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Change password' })
const password = (page: Page) => page.getByTestId('password')
const confirmPassword = (page: Page) => page.getByTestId('confirmPassword')
const save = (page: Page) => page.getByTestId('change-password-save')
const note = (page: Page) => page.getByTestId('change-password-note')
const openDialog = (page: Page) => page.getByTestId('change-password').click()

async function openSecurity(page: Page, member: { email: string; password: string }) {
    await loginAs(page, member.email, member.password)
    await openAccountSecurity(page)
}

async function fillPasswords(page: Page, first: string, second = first) {
    await password(page).fill(first)
    await confirmPassword(page).fill(second)
}

test('a password that is not permitted shows why, at its field', async ({ page, newMember }) => {
    const sent: string[] = []
    page.on('request', request => {
        if (request.url().endsWith(CHANGE)) sent.push(request.url())
    })
    await openSecurity(page, await newMember())
    await openDialog(page)
    await expect(password(page)).toBeFocused()
    await fillPasswords(page, 'elevenchars')
    await save(page).click()
    await expect(dialog(page).getByText('Use at least 12 characters')).toBeVisible()
    await fillPasswords(page, CHANGED_PASSWORD, 'another password')
    await save(page).click()
    await expect(dialog(page).getByText('The passwords are not the same')).toBeVisible()
    expect(sent).toEqual([])
})

test('a password that the server refuses shows its reason', async ({ page, newMember }) => {
    await openSecurity(page, await newMember())
    await openDialog(page)
    // Long enough, and in the list of common passwords of the server
    await fillPasswords(page, '000000000000')
    await save(page).click()
    await expect(
        dialog(page).getByText('The password is one of the most common passwords')
    ).toBeVisible()
    await expect(password(page)).toBeFocused()
    await fillPasswords(page, CHANGED_PASSWORD)
    await save(page).click()
    await expect(note(page)).toContainText('Your password is changed')
})

test('a cancelled proof keeps the form and shows no error', async ({ page, newMember }) => {
    await openSecurity(page, await newMember())
    await askForProof(page, CHANGE)
    await openDialog(page)
    await fillPasswords(page, CHANGED_PASSWORD)
    await save(page).click()
    await expect(page.getByTestId('reauth-password')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('reauth-password')).toHaveCount(0)
    await expect(password(page)).toHaveValue(CHANGED_PASSWORD)
    await expect(password(page)).toBeFocused()
    await expect(dialog(page).getByRole('alert')).toHaveCount(0)
    await expect(page.getByTestId('toast-card')).toHaveCount(0)
})

for (const { layout, use } of [
    { layout: 'wide', use: { viewport: { width: 1280, height: 720 } } },
    // A phone has a sheet, which keeps its content until it is off the screen
    { layout: 'phone', use: { viewport: PHONE, hasTouch: true } },
]) {
    test.describe(layout, () => {
        test.use(use)

        test('a new password ends the other sessions, and only it signs in', async ({
            page,
            browser,
            baseURL,
            newMember,
        }) => {
            const member = await newMember()
            const lines = recordPage(page)
            await openSecurity(page, member)
            const other = await browser.newContext({ baseURL })
            const otherPage = await other.newPage()
            await loginAs(otherPage, member.email, member.password)

            await askForProof(page, CHANGE)
            await openDialog(page)
            if (layout === 'phone') {
                expect((await layoutSizeOf(save(page))).height).toBeGreaterThanOrEqual(44)
            }
            await fillPasswords(page, CHANGED_PASSWORD)
            await save(page).click()
            await page.getByTestId('reauth-password').fill(member.password)
            await page.getByTestId('reauth-submit').click()
            await expect(note(page)).toContainText('Your password is changed')
            await expect(dialog(page)).toHaveCount(0)

            // With no reload
            await expect(otherPage.getByTestId('identifier')).toBeVisible()
            await other.close()

            await expect.poll(() => reactStatesWith(page, CHANGED_PASSWORD)).toBe(0)
            const readable = JSON.stringify([await readableStores(page), lines])
            expect(readable).not.toContain(CHANGED_PASSWORD)
            await openDialog(page)
            await expect(password(page)).toHaveValue('')
            await page.keyboard.press('Escape')
            await expect(dialog(page)).toHaveCount(0)

            // This session stays, also after a reload
            await page.reload()
            await expect(page.getByTestId('change-password')).toBeVisible()

            await signOut(page)
            await signInWith(page, member.email, member.password)
            await expect(page.getByTestId('sign-in-error')).toContainText('Failed to authenticate')
            await signInWith(page, member.email, CHANGED_PASSWORD)
            await expect(appShell(page)).toBeVisible()
        })
    })
}
