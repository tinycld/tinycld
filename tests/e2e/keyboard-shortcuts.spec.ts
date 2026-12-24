// The shortcuts of the shell, and what the rail takes from the manifest of a package. `shortcutstub` is a fixture
// package: `pnpm run e2e` links it, so that this spec needs no feature. The keys `t <letter>` of the old app, which
// opened a package, are not in v1: see "Open items" in CONVERSION.md.
import { expect, test } from './harness/test'
import { appShell, login, navigateToPackage } from './helpers'

test('? opens the list of shortcuts and Escape closes it', async ({ page }) => {
    await login(page)
    await expect(appShell(page)).toBeVisible()
    const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    // With Shift, as a person types a `?`
    await page.keyboard.press('Shift+?')
    await expect(help).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(help).toHaveCount(0)
})

test('the rail shows the name and the icon of the manifest of a package', async ({ page }) => {
    await login(page)
    await navigateToPackage(page, 'shortcutstub', {
        waitFor: page.getByTestId('shortcutstub-landing'),
    })
    const item = page.getByTestId('nav-shortcutstub')
    await expect(item).toHaveAccessibleName('Shortcut Stub')
    // The first stroke of `lightbulb` of lucide.dev. A name that the app does not have gives a question mark.
    await expect(item.locator('svg path[d^="M15 14c.2-1 .7-1.7 1.5-2.5"]')).toBeVisible()
})
