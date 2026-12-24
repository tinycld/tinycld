// The start page sends the user on, and the file of the next page comes late.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openUserMenu, PHONE } from './helpers'

const WIDE = { width: 1280, height: 720 }
const SETTINGS_FILE = /\/assets\/route-a-settings-(?!package)[^/]+\.js$/

/** Holds the file of the settings page, where the start page sends a user of an app with no package. */
async function holdSettings(page: Page) {
    const { promise: isReleased, resolve: release } = Promise.withResolvers<void>()
    const { promise: isAsked, resolve: ask } = Promise.withResolvers<void>()
    await page.route(SETTINGS_FILE, async route => {
        ask()
        await isReleased
        await route.continue()
    })
    return { isAsked, release }
}

/** Signs in, and gives the app at its start page, which waits for the file of the settings. */
async function loginAtStart(page: Page) {
    const held = await holdSettings(page)
    await login(page)
    await held.isAsked
    await expect(page).toHaveURL(/\/$/)
    return held
}

/** Releases the file, and waits until the app had the time to act on it: a move that must not come has come by then. */
async function expectFileOfSettings(page: Page, release: () => void) {
    const answer = page.waitForResponse(SETTINGS_FILE)
    release()
    const url = (await answer).url()
    await page.evaluate(async file => {
        await import(file)
        // Longer than the steps of a move after its file, which take some frames
        for (let frame = 0; frame < 30; frame++) await new Promise(requestAnimationFrame)
    }, url)
}

const settings = (page: Page) => page.getByTestId('settings-index')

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
            await expect(settings(page)).toBeAttached()
            await expect(page).toHaveURL(/\/a\/settings$/)
            const menu = menuOf(page)
            await menu.getByText('Settings', { exact: true }).click()
            await expect(menu).toHaveCount(0)
            await expect(settings(page)).toBeVisible()
        })

        test('stays open while the start page sends the user on, and its Sign out works', async ({
            page,
        }) => {
            const { release } = await loginAtStart(page)
            await openUserMenu(page)
            release()
            await expect(settings(page)).toBeAttached()
            await menuOf(page).getByText('Sign out', { exact: true }).click()
            await expect(page.getByTestId('identifier')).toBeVisible()
        })

        test('signs out while the file does not come', async ({ page }) => {
            const { release } = await loginAtStart(page)
            await openUserMenu(page)
            await menuOf(page).getByText('Sign out', { exact: true }).click()
            await expect(page.getByTestId('identifier')).toBeVisible()
            await expectFileOfSettings(page, release)
            await expect(page).toHaveURL(/\/$/)
            await expect(page.getByTestId('identifier')).toBeVisible()
        })
    })
}

test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('the page that the user chose stays when the file of the settings comes', async ({
        page,
    }) => {
        const { release } = await loginAtStart(page)
        await openUserMenu(page)
        await page.getByTestId('drawer-add-server').click()
        const back = page.getByTestId('connect-back')
        await expect(back).toBeVisible()
        await expectFileOfSettings(page, release)
        await expect(page).toHaveURL(/\/a\/connect$/)
        await expect(back).toBeVisible()
    })
})
