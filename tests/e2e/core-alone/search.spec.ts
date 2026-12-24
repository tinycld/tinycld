// The search in an app with no package that gives one. `search-palette.spec.ts` has the search itself, and the case that
// the owner hides each app with a search.
import { expect, test } from '../harness/test'
import { login, openUserMenu, PHONE } from '../helpers'

test('no key and no button opens a search that finds nothing', async ({ page }) => {
    await login(page)
    // The other buttons of the same part of the rail are there
    await expect(page.getByTestId('nav-help')).toBeVisible()
    await expect(page.getByTestId('nav-search')).toHaveCount(0)

    await page.keyboard.press('/')
    // The next key shows that the page has done the one before
    await page.keyboard.press('Shift+?')
    const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(shortcuts).toBeVisible()
    await expect(shortcuts.getByText('Search across packages')).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'Search', exact: true })).toHaveCount(0)
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true, isMobile: true })

    test('the More drawer has no search', async ({ page }) => {
        await login(page)
        await openUserMenu(page)
        await expect(page.getByTestId('more-drawer').getByTestId('nav-help')).toBeVisible()
        await expect(page.getByTestId('nav-search')).toHaveCount(0)
    })
})
