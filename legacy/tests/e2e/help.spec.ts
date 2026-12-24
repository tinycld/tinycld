// The other cases are in tests/e2e/help.spec.ts. This one waits for G79: until then the web shows no image of a topic.
import { expect, test } from '@playwright/test'
import { login } from './helpers'

test.describe('Help', () => {
    test('a topic image bundled with the package loads', async ({ page }) => {
        await login(page)
        await page.getByTestId('nav-help').click()
        await page.getByText('Light and dark themes').click()
        await expect(page).toHaveURL(/\/help\/core\/themes$/)

        const image = page.locator('img[src*="themes-1"]').first()
        await expect(image).toBeVisible()
        await expect
            .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth))
            .toBeGreaterThan(0)
        await expect(image).not.toHaveAttribute('src', /^data:/)
    })
})
