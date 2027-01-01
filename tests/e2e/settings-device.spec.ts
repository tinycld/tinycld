// The settings screens Appearance and Servers, and the links of About. The order of the apps is in
// `app-order.spec.ts`.
import type { Page } from '@playwright/test'
import { withSettings } from './harness/operator-settings'
import { expect, test } from './harness/test'
import { watchSaves } from './held-writes'
import {
    expectSignedInAs,
    login,
    loginAs,
    openSettingsItem,
    PHONE,
    signInWith,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
    TEST_USER_EMAIL,
} from './helpers'

const LAYOUTS = [
    { layout: 'in a wide window', options: {} },
    { layout: 'on a phone', options: { viewport: PHONE } },
]

const hostOf = (url: string) => new URL(url).host

const servers = (page: Page) => page.getByTestId('saved-servers')
const serverRow = (page: Page, url: string) =>
    servers(page).getByRole('button', { name: hostOf(url), exact: true })
const currentRow = (page: Page, url: string) =>
    servers(page).getByRole('button', { name: `${hostOf(url)} (current server)`, exact: true })
const removeButton = (page: Page, url: string) =>
    servers(page).getByRole('button', { name: `Remove ${hostOf(url)}`, exact: true })

// An icon takes its color from a hook and not from a class, so only a new render can change it
test('a mounted icon takes the color of a new color theme', async ({ page, newMember }) => {
    const { email, password } = await newMember()
    await loginAs(page, email, password)
    await openSettingsItem(page, 'Appearance')
    const mark = page.getByTestId('theme-system').locator('svg')
    await expect(mark).toHaveAttribute('stroke', '#0c8378')

    await page.getByTestId('color-theme-coral-sunset').click()
    await expect(page.locator('html')).toHaveClass(/\btheme-coral-sunset\b/)
    await expect(mark).toHaveAttribute('stroke', '#e80d33')

    await page.getByTestId('color-theme-ocean-teal').click()
    await expect(mark).toHaveAttribute('stroke', '#0c8378')
})

for (const { layout, options } of LAYOUTS) {
    test.describe(layout, () => {
        test.use(options)

        test('the theme and the color stay after a reload', async ({
            page,
            context,
            newMember,
        }) => {
            const { email, password } = await newMember()
            await loginAs(page, email, password)
            await openSettingsItem(page, 'Appearance')
            await expect(page.getByTestId('theme-system')).toBeChecked()
            await expect(page.getByTestId('theme-system')).toContainText('as your device is')
            await expect(page.getByTestId('color-theme-ocean-teal')).toBeChecked()
            const other = await context.newPage()
            // full load: the first load of a second tab
            await other.goto('/a/settings/appearance')
            await expect(other.getByTestId('theme-system')).toBeChecked()

            await page.getByTestId('theme-dark').click()
            await page.getByTestId('color-theme-forest').click()
            await expect(page.getByTestId('theme-dark')).toBeChecked()
            await expect(page.getByTestId('color-theme-forest')).toBeChecked()
            await expect(page.locator('html')).toHaveClass(/\bdark\b/)
            await expect(page.locator('html')).toHaveClass(/\btheme-forest\b/)
            // The other tab gets them from the server, so they are saved before the reload
            await expect(other.getByTestId('theme-dark')).toBeChecked()
            await expect(other.getByTestId('color-theme-forest')).toBeChecked()

            await page.reload()
            await expect(page.getByTestId('theme-dark')).toBeChecked()
            await expect(page.getByTestId('color-theme-forest')).toBeChecked()
            await expect(page.locator('html')).toHaveClass(/\bdark\b/)
            await expect(page.locator('html')).toHaveClass(/\btheme-forest\b/)
        })

        test('a user adds a server in the settings, and removes only that one', async ({
            page,
            server,
            startSecondServer,
        }) => {
            // Another host name: a cookie does not separate two ports of one host
            const second = (await startSecondServer()).url.replace('127.0.0.1', 'localhost')
            await login(page)
            await openSettingsItem(page, 'Servers')
            await expect(currentRow(page, server.url)).toBeDisabled()
            // A web page is always on its own server
            await expect(removeButton(page, server.url)).toHaveCount(0)
            // What a browser does, and not the promise of the native app
            await expect(page.getByTestId('servers-intro')).toContainText('you sign in there')

            await page.getByTestId('settings-add-server').click()
            await page.getByTestId('server-address').fill(second)
            await page.getByTestId('connect-submit').click()
            // the address is the subject: the sign-in form of each server looks the same
            await expect(page).toHaveURL(`${second}/`)
            await signInWith(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
            await expectSignedInAs(page, TEST_COLLABORATOR_EMAIL)

            // The new server lists the one that the user came from
            await openSettingsItem(page, 'Servers')
            await expect(currentRow(page, second)).toBeDisabled()
            await serverRow(page, server.url).click()
            await expectSignedInAs(page, TEST_USER_EMAIL)
            expect(new URL(page.url()).host).toBe(hostOf(server.url))

            await openSettingsItem(page, 'Servers')
            await expect(serverRow(page, second)).toBeEnabled()
            const question = page.getByTestId('confirm-dialog-body')
            await removeButton(page, second).click()
            await expect(question).toContainText(`This removes ${hostOf(second)} from your list`)
            await page.getByRole('button', { name: 'Cancel', exact: true }).click()
            await expect(question).toHaveCount(0)
            await expect(serverRow(page, second)).toBeVisible()
            await removeButton(page, second).click()
            await page.getByRole('button', { name: 'Remove', exact: true }).click()
            await expect(serverRow(page, second)).toHaveCount(0)
            await expect(currentRow(page, server.url)).toBeVisible()
        })

        test('Disconnect signs the user out and shows the page of the servers', async ({
            page,
        }) => {
            await login(page)
            await openSettingsItem(page, 'Servers')
            await page.getByTestId('disconnect-server').click()
            await expect(page.getByTestId('server-address')).toBeVisible()
            await page.getByTestId('connect-back').click()
            await expect(page.getByTestId('identifier')).toBeVisible()
        })
    })
}

test('a choice that did not load says so, and loads after another try', async ({ page }) => {
    let isRefused = true
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            const isTheme = frame.t === 'sub' && JSON.stringify(frame.where)?.includes('"theme"')
            if (!isRefused || !isTheme) {
                server.send(message)
                return
            }
            // In place of the server: no rule of it refuses this read
            socket.send(
                JSON.stringify({ t: 'error', id: frame.id, code: 'forbidden', message: 'no' })
            )
        })
    })
    await login(page, { startAt: '/a/settings/appearance' })
    const failure = page.getByTestId('theme-failure')
    await expect(failure).toContainText('This setting did not load.')
    await expect(page.getByTestId('theme-dark')).toBeDisabled()
    await expect(page.getByTestId('color-theme-failure')).toHaveCount(0)
    await page.getByTestId('theme-dark').press('Space')
    await page.getByTestId('theme-dark').press('ArrowUp')

    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByTestId('theme-dark')).toBeEnabled()
    await expect(failure).toHaveCount(0)
    // The keys on the disabled choice changed nothing
    await expect(page.getByTestId('theme-system')).toBeChecked()
})

/** How far the page and each part of it is scrolled, after the time in which a key scrolls. */
const scrolled = (page: Page) =>
    page.evaluate(async () => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
        return [...document.querySelectorAll('*')].reduce(
            (sum, { scrollTop }) => sum + scrollTop,
            0
        )
    })

test('the keys choose the theme and the color', async ({ page, newMember }) => {
    const { email, password } = await newMember()
    const saves = watchSaves(page)
    // So low that the page can scroll
    await page.setViewportSize({ width: 1280, height: 300 })
    await loginAs(page, email, password)
    await openSettingsItem(page, 'Appearance')
    const theme = (name: string) => page.getByTestId(`theme-${name}`)
    const color = (name: string) => page.getByTestId(`color-theme-${name}`)
    await expect(theme('system')).toBeChecked()

    await theme('light').focus()
    const before = await scrolled(page)
    await page.keyboard.press('Space')
    await expect(theme('light')).toBeChecked()
    expect(await scrolled(page)).toBe(before)

    // An arrow key chooses, and goes around at the end
    await page.keyboard.press('ArrowDown')
    await expect(theme('dark')).toBeChecked()
    await expect(theme('dark')).toBeFocused()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.keyboard.press('ArrowDown')
    await expect(theme('system')).toBeChecked()
    await page.keyboard.press('End')
    await expect(theme('dark')).toBeChecked()

    // A held key saves only the first and the last choice
    await expect.poll(() => saves.length).toBe(4)
    for (let step = 0; step < 5; step++) await page.keyboard.down('ArrowUp')
    await expect(theme('system')).toBeFocused()
    await expect(theme('light')).toBeChecked()
    await page.keyboard.up('ArrowUp')
    await expect(theme('system')).toBeChecked()
    await expect.poll(() => saves.length).toBe(6)

    // Tab stops one time in each group, on the choice
    await page.keyboard.press('Tab')
    await expect(color('ocean-teal')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(theme('system')).toBeFocused()
})

declare global {
    interface Window {
        __opened?: string
    }
}

/**
 * The address that a link of About opens. The page gets another `window.open`: a new tab with `noopener` does not go
 * through `route`, so its request would leave the machine.
 */
async function openedBy(page: Page, link: string): Promise<string | undefined> {
    await page.evaluate(() => {
        window.open = address => {
            window.__opened = String(address)
            return null
        }
    })
    await page.getByRole('link', { name: link }).click()
    return page.evaluate(() => window.__opened)
}

test('About opens the addresses of TinyCld', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'About')
    expect(await openedBy(page, 'Privacy policy')).toBe('https://tinycld.org/privacy')
    expect(await openedBy(page, 'Source code')).toBe('https://github.com/tinycld/tinycld')
    // They are of the native app
    await expect(page.getByTestId('about-bundle')).toHaveCount(0)
    await expect(page.getByTestId('about-build')).toHaveCount(0)
})

test('About opens the addresses of the operator', async ({ page, startSecondServer }) => {
    const settings = {
        FERROBASE_PKG_CORE_PRIVACY_URL: 'https://legal.example.com/privacy',
        FERROBASE_PKG_CORE_SOURCE_URL: 'https://code.example.com/tinycld',
    }
    const { url } = await withSettings(settings, () => startSecondServer())
    await login(page, { startAt: url })
    await openSettingsItem(page, 'About')
    // Until the server answers, the link opens the address of TinyCld
    await expect
        .poll(() => openedBy(page, 'Privacy policy'))
        .toBe('https://legal.example.com/privacy')
    expect(await openedBy(page, 'Source code')).toBe('https://code.example.com/tinycld')
})
