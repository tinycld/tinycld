import { expect, test } from './harness/test'
import { login, PHONE } from './helpers'

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test.describe(`Document title at ${viewport.width} px`, () => {
        test.use({ viewport })

        test('a page before the sign-in has the brand and its own name', async ({ page }) => {
            await page.goto('/a/connect')
            await expect(page).toHaveTitle('TinyCld: Connect')
        })

        test('the settings page has the brand and its area', async ({ page }) => {
            await login(page)
            await page.goto('/a/settings')
            await expect(page).toHaveTitle('TinyCld: Settings')
        })
    })
}
