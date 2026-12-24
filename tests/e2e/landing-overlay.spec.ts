// The start page sends the user on, and the file of the next page comes late.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openUserMenu, PHONE } from './helpers'

const WIDE = { width: 1280, height: 720 }
// The page of the package that is first in the rail: the fixture `shortcutstub`, and not one of its further pages
const LANDING_FILE = /\/assets\/route-shortcutstub-(?!guard)[^/]+\.js$/

/** Holds the file of the landing page. The first `failures` requests for it fail at once. */
async function holdLanding(page: Page, failures: number) {
    const { promise: isReleased, resolve: release } = Promise.withResolvers<void>()
    const { promise: isAsked, resolve: ask } = Promise.withResolvers<void>()
    let requests = 0
    await page.route(LANDING_FILE, async route => {
        requests += 1
        if (requests <= failures) return route.abort()
        ask()
        await isReleased
        await route.continue()
    })
    return { isAsked, release }
}

/** Signs in, and gives the app at its start page, which waits for the file of the landing page. */
async function loginAtStart(page: Page, { failures = 0 } = {}) {
    const held = await holdLanding(page, failures)
    await login(page, { startAt: '/' })
    await held.isAsked
    await expect(page).toHaveURL(/\/$/)
    return held
}

/** Releases the file, and waits until the app had the time to act on it: a move that must not come has come by then. */
async function expectFileOfLanding(page: Page, release: () => void) {
    const answer = page.waitForResponse(LANDING_FILE)
    release()
    const url = (await answer).url()
    await page.evaluate(async file => {
        await import(file)
        // Longer than the steps of a move after its file, which take some frames
        for (let frame = 0; frame < 30; frame++) await new Promise(requestAnimationFrame)
    }, url)
}

const landing = (page: Page) => page.getByTestId('shortcutstub-landing')

for (const { name, size, menuOf } of [
    {
        name: 'the More drawer',
        size: PHONE,
        menuOf: (page: Page) => page.getByTestId('more-drawer'),
    },
    { name: 'the user menu', size: WIDE, menuOf: (page: Page) => page.getByRole('menu') },
]) {
    test.describe(name, () => {
        test.use({ viewport: size })

        test('stays open while the start page sends the user on, and its Settings works', async ({
            page,
        }) => {
            const { release } = await loginAtStart(page)
            await openUserMenu(page)
            release()
            await expect(landing(page)).toBeAttached()
            await expect(page).toHaveURL(/\/shortcutstub$/)
            const menu = menuOf(page)
            await menu.getByText('Settings', { exact: true }).click()
            await expect(menu).toHaveCount(0)
            await expect(page.getByTestId('settings-index')).toBeVisible()
        })

        test('stays open while the start page sends the user on, and its Sign out works', async ({
            page,
        }) => {
            const { release } = await loginAtStart(page)
            await openUserMenu(page)
            release()
            await expect(landing(page)).toBeAttached()
            await menuOf(page).getByText('Sign out', { exact: true }).click()
            await expect(page.getByTestId('identifier')).toBeVisible()
        })

        test('signs out while the file does not come', async ({ page }) => {
            const { release } = await loginAtStart(page)
            await openUserMenu(page)
            await menuOf(page).getByText('Sign out', { exact: true }).click()
            await expect(page.getByTestId('identifier')).toBeVisible()
            await expectFileOfLanding(page, release)
            await expect(page).toHaveURL(/\/$/)
            await expect(page.getByTestId('identifier')).toBeVisible()
        })
    })
}

test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('the page that the user chose stays when the file of the landing page comes', async ({
        page,
    }) => {
        const { release } = await loginAtStart(page)
        await openUserMenu(page)
        await page.getByTestId('drawer-add-server').click()
        const back = page.getByTestId('connect-back')
        await expect(back).toBeVisible()
        await expectFileOfLanding(page, release)
        await expect(page).toHaveURL(/\/a\/connect$/)
        await expect(back).toBeVisible()
    })

    test('the page that the user chose keeps its text when the file loads again after a failure', async ({
        page,
    }) => {
        const { release } = await loginAtStart(page, { failures: 1 })
        await openUserMenu(page)
        await page.getByTestId('drawer-add-server').click()
        const address = page.getByTestId('server-address')
        await address.fill('cloud.example.com')
        await expectFileOfLanding(page, release)
        await expect(page).toHaveURL(/\/a\/connect$/)
        await expect(address).toHaveValue('cloud.example.com')
    })

    test('the app opens when the file fails one time', async ({ page }) => {
        const { release } = await loginAtStart(page, { failures: 1 })
        release()
        await expect(landing(page)).toBeVisible()
    })
})
