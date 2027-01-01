// "Sign out everywhere" of the own account. Each test has a user of its own, because it ends each session of the user.
// `sign-out-everywhere.test.ts` of core has the push messages, the app passwords and each answer of the server.
import type { Page } from '@playwright/test'
import type { NewMember } from './harness/accounts'
import { expect, test } from './harness/test'
import {
    appShell,
    expectSignedInAs,
    loginAs,
    openAccountSecurity,
    openSettingsItem,
    PHONE,
    signInWith,
    signOut,
} from './helpers'

const SIGN_OUT = '**/api/auth/sign-out'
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
async function holdRequest(
    page: Page,
    end: 'continue' | 'abort',
    url = SIGN_OUT_ALL
): Promise<() => void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    await page.route(url, async route => {
        await promise
        await route[end]()
    })
    return resolve
}

/** The page is shown or hidden for the app, as after a change of the tab. */
const showPage = (page: Page, state: DocumentVisibilityState) =>
    page.evaluate(state => {
        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => state,
        })
        document.dispatchEvent(new Event('visibilitychange'))
    }, state)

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

// full load: the first load of a second tab of the browser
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

    test('when its renewal gives another user before it hears of the sign-in', async ({
        page,
        context,
        newMember,
    }) => {
        const first = await newMember()
        const second = await newMember()
        await loginAs(page, first.email, first.password)
        const tab = await context.newPage()
        await holdTabEvents(tab)
        await tab.clock.install()
        let closeConnection = () => {}
        await tab.routeWebSocket('**/ws', socket => {
            const server = socket.connectToServer()
            closeConnection = () => {
                server.close()
                socket.close()
            }
        })
        await tab.goto('/a/settings')
        await expectSignedInAs(tab, first.email)

        // The server never gets this sign-out. Else it ends the connection of `tab`, which is a true end by the server
        await page.route(SIGN_OUT, route => route.abort())
        await signOut(page)
        await signInWith(page, second.email, second.password)
        await expect(appShell(page)).toBeVisible()

        // The access token of `tab` is then too old, so its next connection asks for a renewal with the cookie
        const renewal = tab.waitForResponse('**/api/auth/refresh')
        await tab.clock.setSystemTime(Date.now() + 60 * 60 * 1000)
        closeConnection()
        expect((await (await renewal).json()).user.email).toBe(second.email)
        await expect(form(tab)).toBeVisible()
        await expect(notice(tab)).toHaveCount(0)

        await tab.evaluate(() => window.releaseTabEvents?.())
        await expectSignedInAs(tab, second.email)
    })
})

test('a double press sends one request, and gives one text', async ({ page, newMember }) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openAccountSecurity(page)
    const goOn = await holdRequest(page, 'continue')
    await button(page).click()
    await expect(confirm(page)).toBeVisible()
    const sent: string[] = []
    page.on('request', request => {
        const { pathname } = new URL(request.url())
        if (pathname.startsWith('/api/auth/') && request.method() === 'POST') sent.push(pathname)
    })
    // In one step: after the first press the dialog goes away, and a mouse can be too late
    await confirm(page).evaluate((element: HTMLElement) => {
        element.click()
        element.click()
    })
    await expect(notice(page)).toHaveText(WAITING)
    goOn()
    await expect(notice(page)).toHaveText(ENDED)
    // Ferrobase renews the token first, to see whose the cookie is
    expect(sent).toEqual(['/api/auth/refresh', '/api/auth/sign-out-all'])
})

// full load: the first load of a second tab of the browser
test.describe('a sign-out in another tab while the dialog is open', () => {
    /** The dialog is open on `page`, and `tab` is of the same user. */
    async function openDialogAndTab(page: Page, { email, password }: NewMember): Promise<Page> {
        await loginAs(page, email, password)
        const tab = await page.context().newPage()
        await tab.goto('/a/settings')
        await expect(appShell(tab)).toBeVisible()
        await openAccountSecurity(page)
        await button(page).click()
        await expect(confirm(page)).toBeVisible()
        return tab
    }

    async function expectOnlyForm(page: Page): Promise<void> {
        await expect(form(page)).toBeVisible()
        await expect(dialog(page)).toHaveCount(0)
        await expect(confirm(page)).toHaveCount(0)
        await expect(button(page)).toHaveCount(0)
    }

    test('takes the dialog away when the page hears it from the tab', async ({
        page,
        newMember,
    }) => {
        const tab = await openDialogAndTab(page, await newMember())
        const goOn = await holdRequest(tab, 'continue', SIGN_OUT)
        await signOut(tab)
        await expectOnlyForm(page)
        await expect(notice(page)).toHaveCount(0)
        goOn()
    })

    test('takes the dialog away when the page hears it from the server', async ({
        page,
        newMember,
    }) => {
        await holdTabEvents(page)
        const tab = await openDialogAndTab(page, await newMember())
        await signOut(tab)
        await expectOnlyForm(page)
        await expect(notice(page)).toContainText(BY_SERVER)
    })

    test('does not stop a press that the server gets first', async ({
        page,
        browser,
        baseURL,
        newMember,
    }) => {
        const member = await newMember()
        const other = await browser.newContext({ baseURL })
        const otherPage = await other.newPage()
        await loginAs(otherPage, member.email, member.password)
        await holdTabEvents(page)
        const tab = await openDialogAndTab(page, member)
        const goOn = await holdRequest(tab, 'continue', SIGN_OUT)
        await signOut(tab)
        await confirm(page).click()
        await expectOnlyForm(page)
        await expect(notice(page)).toHaveText(ENDED)
        // It is true
        await expect(form(otherPage)).toBeVisible()
        await page.evaluate(() => window.releaseTabEvents?.())
        await expect(notice(page)).toHaveText(ENDED)
        goOn()
        await other.close()
    })

    test('makes a press fail when the server ended the session first, and the form says it', async ({
        page,
        browser,
        baseURL,
        newMember,
    }) => {
        const member = await newMember()
        const other = await browser.newContext({ baseURL })
        const otherPage = await other.newPage()
        await loginAs(otherPage, member.email, member.password)
        await holdTabEvents(page)
        const tab = await openDialogAndTab(page, member)
        const onItsWay = Promise.withResolvers<void>()
        const ended = Promise.withResolvers<boolean>()
        const isHeld = Promise.withResolvers<void>()
        // The press stops the request of the tab (gap G186), so a request that is already on its way to the server is
        // the one that can end the session first: the test sends it itself, with `route.fetch()`
        await tab.route(SIGN_OUT, async route => {
            isHeld.resolve()
            await onItsWay.promise
            ended.resolve(route.fetch().then(answer => answer.ok()))
        })
        const sendPress = await holdRequest(page, 'continue')
        await signOut(tab)
        // A press that comes while the tab still renews its token would stop the sign-out before it goes out
        await isHeld.promise
        await confirm(page).click()
        await expect(notice(page)).toHaveText(WAITING)
        onItsWay.resolve()
        expect(await ended.promise).toBe(true)
        sendPress()
        await expect(notice(page)).toHaveText(NOT_ENDED)
        await expectOnlyForm(page)
        await page.evaluate(() => window.releaseTabEvents?.())
        await expect(notice(page)).toHaveText(NOT_ENDED)
        // It is true
        await otherPage.reload()
        await expect(appShell(otherPage)).toBeVisible()
        await other.close()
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

/**
 * A press of `page` whose request is held, and then a sign-in in another tab while `page` is hidden. The sign-in stops
 * the request (gap G175), and the text on the form goes away with the form. The answer is the other tab.
 */
async function signInElsewhereDuringPress(
    page: Page,
    { email, password }: NewMember
): Promise<Page> {
    await loginAs(page, email, password)
    const tab = await page.context().newPage()
    // full load: the other tab of the same browser starts the app
    await tab.goto('/a/settings')
    await expect(appShell(tab)).toBeVisible()
    await openAccountSecurity(page)
    // Never released: a sign-in does not wait for it
    await holdRequest(page, 'abort')
    await button(page).click()
    await confirm(page).click()
    await expect(notice(page)).toHaveText(WAITING)
    // The person goes to the other tab. A browser of a test hides no tab, so the page says it itself
    await showPage(page, 'hidden')
    await signInWith(tab, email, password)
    await expect(appShell(tab)).toBeVisible()
    await expect(appShell(page)).toBeVisible()
    return tab
}

const FAILURE = 'The server did not confirm that your other devices are signed out'

test('a sign-in in another tab while the request is held leaves the failure in the app', async ({
    page,
    newMember,
}) => {
    await signInElsewhereDuringPress(page, await newMember())
    const toast = page.getByTestId('toast-card')
    // A message in a hidden tab would end before anyone reads it
    await expect(toast).toHaveCount(0)
    await showPage(page, 'visible')
    await expect(toast).toContainText(FAILURE)
})

test('the failure waits for the next sign-in when the hidden page is signed out before it shows', async ({
    page,
    newMember,
}) => {
    const member = await newMember()
    const tab = await signInElsewhereDuringPress(page, member)
    await signOut(tab)
    await expect(form(page)).toBeVisible()
    await showPage(page, 'visible')
    await signInWith(page, member.email, member.password)
    await expect(page.getByTestId('toast-card')).toContainText(FAILURE)
})

test('a later press of another tab that the server confirms takes the failure away', async ({
    page,
    newMember,
}) => {
    const member = await newMember()
    const tab = await signInElsewhereDuringPress(page, member)
    await openAccountSecurity(tab)
    await button(tab).click()
    await confirm(tab).click()
    await expect(notice(tab)).toHaveText(ENDED)
    await signInWith(tab, member.email, member.password)
    await expect(appShell(page)).toBeVisible()
    await showPage(page, 'visible')
    // A message would show before this page is open
    await openSettingsItem(page, 'Profile')
    // One look, with no wait: a message goes away by itself after some seconds
    expect(await page.getByTestId('toast-card').count()).toBe(0)
    // Nothing of the user stays in the store of the browser for this
    const keys = await page.evaluate(() => Object.keys(localStorage))
    expect(keys.filter(key => key.startsWith('tinycld_signed_out_everywhere'))).toEqual([])
})

test('a user who is signed in again while the request is held reads the failure in the app', async ({
    page,
    newMember,
}) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openAccountSecurity(page)
    // Never released: a sign-in does not wait for it
    await holdRequest(page, 'abort')
    await button(page).click()
    await confirm(page).click()
    await expect(notice(page)).toHaveText(WAITING)
    await signInWith(page, email, password)
    await expect(appShell(page)).toBeVisible()
    // The sign-in stops the held request (Ferrobase, gap G175), so the failure is known at once
    const toast = page.getByTestId('toast-card')
    await expect(toast).toBeVisible()
    // Away from Security, to see that the button of the message opens it
    await openSettingsItem(page, 'Profile')
    await expect(button(page)).toHaveCount(0)
    await expect(toast).toContainText(
        'The server did not confirm that your other devices are signed out'
    )
    await expect(toast).toContainText('Look at Signed-in devices.')
    await toast.getByRole('button', { name: 'Open Signed-in devices' }).click()
    await expect(button(page)).toBeVisible()
})
