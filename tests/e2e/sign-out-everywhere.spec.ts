// "Sign out everywhere" of the own account. Each test has a user of its own, because it ends each session of the user.
// `sign-out-everywhere.test.ts` of core has the push messages, the app passwords and each answer of the server.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import {
    appShell,
    loginAs,
    openAccountSecurity,
    openSettingsItem,
    PHONE,
    signInWith,
    signOut,
} from './helpers'

const SIGN_OUT_ALL = '**/api/auth/sign-out-all'
const ENDED = 'You are signed out on each device.'
const WAITING =
    'This device is signed out. The server did not confirm yet that the other devices are signed out.'
const NOT_ENDED =
    'This device is signed out. The other devices can still be signed in, because the server did not confirm it. Sign in and try again.'
/** The start of the text for a session that ended with no sign-out on that device. */
const BY_SERVER = 'Your session ended'

declare global {
    interface Window {
        releaseTabEvents?: () => void
    }
}

const button = (page: Page) => page.getByTestId('sign-out-everywhere')
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Sign out everywhere?' })
const confirm = (page: Page) => page.getByTestId('sign-out-everywhere-confirm')
const notice = (page: Page) => page.getByTestId('sign-in-notice')
const form = (page: Page) => page.getByTestId('identifier')

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`it signs out this device and another one, at ${viewport.width} px`, async ({
        page,
        browser,
        baseURL,
        newMember,
    }) => {
        const { email, password } = await newMember()
        await page.setViewportSize(viewport)
        await loginAs(page, email, password)
        const other = await browser.newContext({ baseURL })
        const otherPage = await other.newPage()
        await loginAs(otherPage, email, password)

        await openAccountSecurity(page)
        await button(page).click()
        await expect(dialog(page)).toContainText('This device and each other device are signed out')
        await expect(dialog(page)).toContainText('app passwords continue to work')

        // A cancel changes nothing
        await dialog(page).getByRole('button', { name: 'Cancel' }).click()
        await expect(dialog(page)).toHaveCount(0)
        await expect(button(page)).toBeFocused()
        await expect(appShell(page)).toBeVisible()
        await otherPage.reload()
        await expect(appShell(otherPage)).toBeVisible()

        await button(page).click()
        await confirm(page).click()
        await expect(form(page)).toBeVisible()
        await expect(notice(page)).toHaveText(ENDED)
        // With no reload
        await expect(form(otherPage)).toBeVisible()
        await expect(notice(otherPage)).toContainText(BY_SERVER)
        await expect(notice(page)).toHaveText(ENDED)

        // The notice does not come back after the next sign-in
        await signInWith(page, email, password)
        await expect(appShell(page)).toBeVisible()
        await signOut(page)
        await expect(notice(page)).toHaveCount(0)
        await other.close()
    })
}

/** The request of the page waits until the call of the answer, and then goes to the server or fails. */
async function holdRequest(page: Page, end: 'continue' | 'abort'): Promise<() => void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    await page.route(SIGN_OUT_ALL, async route => {
        await promise
        await route[end]()
    })
    return resolve
}

/** The page hears of the changes of another tab only after `releaseTabEvents`. */
const holdTabEvents = (page: Page) =>
    page.addInitScript(() => {
        const held: StorageEvent[] = []
        const hold = (event: StorageEvent) => {
            event.stopImmediatePropagation()
            held.push(event)
        }
        // Before each listener of the app
        window.addEventListener('storage', hold)
        window.releaseTabEvents = () => {
            window.removeEventListener('storage', hold)
            for (const { key, newValue } of held) {
                window.dispatchEvent(new StorageEvent('storage', { key, newValue }))
            }
        }
    })

test.describe('another tab of the browser is signed out, and has no text at the end', () => {
    test('when it hears of the sign-out before the server ends its session', async ({
        page,
        context,
        newMember,
    }) => {
        const { email, password } = await newMember()
        await loginAs(page, email, password)
        const tab = await context.newPage()
        await tab.goto('/a/settings')
        await expect(appShell(tab)).toBeVisible()
        await openAccountSecurity(page)
        const goOn = await holdRequest(page, 'continue')
        await button(page).click()
        await confirm(page).click()
        await expect(form(tab)).toBeVisible()
        goOn()
        await expect(notice(page)).toHaveText(ENDED)
        await expect(form(tab)).toBeVisible()
        await expect(notice(tab)).toHaveCount(0)
    })

    test('when the server ends its session before it hears of the sign-out', async ({
        page,
        context,
        newMember,
    }) => {
        const { email, password } = await newMember()
        await loginAs(page, email, password)
        const tab = await context.newPage()
        await holdTabEvents(tab)
        await tab.goto('/a/settings')
        await expect(appShell(tab)).toBeVisible()
        await openAccountSecurity(page)
        await button(page).click()
        await confirm(page).click()
        await expect(notice(page)).toHaveText(ENDED)
        await expect(notice(tab)).toContainText(BY_SERVER)
        await tab.evaluate(() => window.releaseTabEvents?.())
        await expect(notice(tab)).toHaveCount(0)
        await expect(form(tab)).toBeVisible()
    })
})

test('with no answer of the server, the form says that the other devices can still be signed in', async ({
    page,
    newMember,
}) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openAccountSecurity(page)
    const fail = await holdRequest(page, 'abort')
    await button(page).click()
    await confirm(page).click()
    await expect(form(page)).toBeVisible()
    await expect(notice(page)).toHaveText(WAITING)
    fail()
    await expect(notice(page)).toHaveText(NOT_ENDED)

    // The user does what the text says
    await page.unroute(SIGN_OUT_ALL)
    await signInWith(page, email, password)
    await expect(appShell(page)).toBeVisible()
    await openAccountSecurity(page)
    await button(page).click()
    await confirm(page).click()
    await expect(notice(page)).toHaveText(ENDED)
})

test('a user who is signed in again before the failure reads it in the app', async ({
    page,
    newMember,
}) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openAccountSecurity(page)
    const fail = await holdRequest(page, 'abort')
    await button(page).click()
    await confirm(page).click()
    await expect(notice(page)).toHaveText(WAITING)
    await signInWith(page, email, password)
    await expect(appShell(page)).toBeVisible()
    await expect(page.getByTestId('toast-card')).toHaveCount(0)
    // Away from Security, to see that the button of the message opens it
    await openSettingsItem(page, 'Profile')
    await expect(button(page)).toHaveCount(0)
    fail()
    const toast = page.getByTestId('toast-card')
    await expect(toast).toContainText(
        'The server did not confirm that your other devices are signed out'
    )
    await expect(toast).toContainText('Look at Signed-in devices.')
    await toast.getByRole('button', { name: 'Open Signed-in devices' }).click()
    await expect(button(page)).toBeVisible()
})
