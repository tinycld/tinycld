import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { appShell, login, openUserMenu, PHONE } from './helpers'

const root = (page: Page) => page.locator('html')

test('the theme follows the device until the user chooses one', async ({
    startSecondServer,
    page,
}) => {
    // A server of its own: the test needs a user with no choice
    const { url } = await startSecondServer()
    await page.emulateMedia({ colorScheme: 'dark' })
    await login(page, { startAt: `${url}/a/settings/appearance` })
    await expect(root(page)).toHaveClass(/\bdark\b/)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(root(page)).not.toHaveClass(/\bdark\b/)

    await page.getByTestId('theme-dark').click()
    await expect(root(page)).toHaveClass(/\bdark\b/)
    await page.getByTestId('theme-system').click()
    await expect(root(page)).not.toHaveClass(/\bdark\b/)
})

declare global {
    interface Window {
        __mounts?: number
    }
}

test('a page keeps its state when the window crosses a breakpoint', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await login(page, { startAt: '/a/settings', landed: page.getByTestId('settings-index') })
    // No page of core has a text field yet, so the test puts one in the page. A page that mounts again loses it.
    await page.getByTestId('settings-index').evaluate(content => {
        const draft = document.createElement('input')
        draft.setAttribute('aria-label', 'Draft')
        content.append(draft)
        window.__mounts = 0
        new MutationObserver(changes => {
            const added = changes.flatMap(change => [...change.addedNodes])
            const isPage = (node: Node) =>
                node instanceof Element &&
                (node.matches('[data-testid="settings-index"]') ||
                    node.querySelector('[data-testid="settings-index"]') !== null)
            window.__mounts = (window.__mounts ?? 0) + added.filter(isPage).length
        }).observe(document, { subtree: true, childList: true })
    })
    const draft = page.getByLabel('Draft', { exact: true })
    await draft.fill('not sent yet')

    const widths = [
        { size: { width: 1280, height: 720 }, shows: 'nav-home' },
        { size: { width: 800, height: 720 }, shows: 'nav-home' },
        { size: PHONE, shows: 'nav-more' },
    ]
    for (const { size, shows } of widths) {
        await page.setViewportSize(size)
        await expect(page.getByTestId(shows)).toBeVisible()
        await expect(draft).toHaveValue('not sent yet')
        await expect(draft).toBeFocused()
    }
    expect(await page.evaluate(() => window.__mounts)).toBe(0)
})

test('the rail takes the height of the window, and scrolls when the window is too low', async ({
    page,
}) => {
    const low = 160
    await page.setViewportSize({ width: PHONE.height, height: low })
    await login(page)
    const userMenu = page.getByRole('button', { name: 'User menu', exact: true })
    // The button waits for the same facts as the packages, so the rail has each entry when it shows
    await expect(page.getByTestId('nav-search')).toBeVisible()
    await expect.poll(async () => (await railBox(userMenu)).height).toBe(low)
    // Each package adds an entry, so the spec measures the entries and does not assume a height
    const { content } = await railBox(userMenu)
    expect(content).toBeGreaterThan(low)
    await expect(userMenu).not.toBeInViewport()
    await userMenu.scrollIntoViewIfNeeded()
    await expect(userMenu).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId('nav-home')).not.toBeInViewport()

    const high = content + 200
    await page.setViewportSize({ width: PHONE.height, height: high })
    // Nothing to scroll, and the last entry is at the end of the window, with 12 px below it
    await expect
        .poll(() => railBox(userMenu))
        .toEqual({ top: 0, height: high, content: high, end: high - 12 })
    await expect(page.getByTestId('nav-home')).toBeInViewport({ ratio: 1 })
})

/** The part of the rail that scrolls, the height of its content, and the lower edge of its last entry. */
const railBox = (lastEntry: Locator) =>
    lastEntry.evaluate(entry => {
        let rail = entry.parentElement
        while (rail !== null && getComputedStyle(rail).overflowY !== 'auto')
            rail = rail.parentElement
        if (rail === null || rail.querySelector('[data-testid="settings-index"]') !== null)
            throw new Error('the rail does not scroll by itself')
        const { top, height } = rail.getBoundingClientRect()
        return {
            top,
            height,
            content: rail.scrollHeight,
            end: entry.getBoundingClientRect().bottom,
        }
    })

test('the More drawer of a phone closes with Escape and with a press beside it', async ({
    page,
}) => {
    await page.setViewportSize(PHONE)
    await login(page)
    const drawer = page.getByTestId('more-drawer')

    await openUserMenu(page)
    await expect(drawer).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    await expect(page.getByTestId('nav-more')).toBeFocused()

    await openUserMenu(page)
    await expect(drawer).toBeVisible()
    await expect(page.getByRole('button', { name: /^Close/ })).toHaveAccessibleName('Close menu')
    await page.mouse.click(PHONE.width / 2, 40)
    await expect(drawer).toHaveCount(0)
    await expect(appShell(page)).toBeVisible()

    await openUserMenu(page)
    await drawer.getByText('Settings', { exact: true }).click()
    await expect(page.getByTestId('settings-index')).toBeVisible()
    await expect(drawer).toHaveCount(0)
})
