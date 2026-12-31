// A sign-in of a browser waits for the lock that its renewals and sign-outs hold. The button says so. The test holds
// the lock itself, as a tab that stopped would, and the clock of the page is stopped: else the sign-in takes the lock
// after 2 seconds.
import { REFRESH_LOCK } from '@ferrobase/client/auth'
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { appShell, signInWith, signOut } from './helpers'

declare global {
    interface Window {
        releaseSignInLock?: () => void
    }
}

const SIGN_IN = '**/api/auth/sign-in'
const WAITING = 'Waiting for an earlier request…'

const holdLock = (page: Page) =>
    page.evaluate(
        lock =>
            new Promise<void>(isHeld => {
                void navigator.locks.request(lock, () => {
                    isHeld()
                    return new Promise<void>(release => {
                        window.releaseSignInLock = release
                    })
                })
            }),
        REFRESH_LOCK
    )

test('the sign-in button says that it waits for an earlier request, and only then', async ({
    page,
    newMember,
}) => {
    const { email, password } = await newMember()
    const button = page.getByTestId('login-submit')
    await page.clock.install()
    // full load: the first load of the app, after the clock of the test is in place
    await page.goto('/a/settings')
    await expect(button).toHaveText('Sign in')

    await holdLock(page)
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5_000)
    await signInWith(page, email, password)
    await expect(button).toHaveText(WAITING)
    await page.clock.resume()
    await page.evaluate(() => window.releaseSignInLock?.())
    await expect(appShell(page)).toBeVisible()

    // With a free lock, the button says nothing while the request runs
    await signOut(page)
    const { promise: isReleased, resolve: release } = Promise.withResolvers<void>()
    await page.route(SIGN_IN, async route => {
        await isReleased
        await route.continue()
    })
    const isSent = page.waitForRequest(SIGN_IN)
    await signInWith(page, email, password)
    await isSent
    await expect(button).toHaveText('Sign in')
    release()
    await expect(appShell(page)).toBeVisible()
})
