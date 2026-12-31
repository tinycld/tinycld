import { expect, test } from './harness/test'
import { login, PHONE } from './helpers'

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test.describe(`Document title at ${viewport.width} px`, () => {
        test.use({ viewport })

        test('a page before the sign-in has the brand and its own name', async ({ page }) => {
            // full load: a page outside the app shell, with nobody signed in
            await page.goto('/a/connect')
            await expect(page).toHaveTitle('TinyCld: Connect')
        })

        test('the settings page has the brand, the organization and its area', async ({ page }) => {
            await login(page, { startAt: '/a/settings' })
            await expect(page).toHaveTitle('TinyCld: Test Organization — Settings')
        })

        test('the help has the brand, the organization and its area', async ({ page }) => {
            await login(page, { startAt: '/a/help' })
            await expect(page).toHaveTitle('TinyCld: Test Organization — Help')
        })

        test('a settings screen also has its own name', async ({ page }) => {
            await login(page, { startAt: '/a/settings/profile' })
            await expect(page).toHaveTitle('TinyCld: Test Organization — Settings — Profile')
        })
    })
}
