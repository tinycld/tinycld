// The start page of an app with no package: `/` sends the person to the settings. `landing-overlay.spec.ts` has the
// start page with a package.
import { expect, test } from '../harness/test'
import { login, PHONE } from '../helpers'

for (const { layout, viewport } of [
    { layout: 'wide', viewport: { width: 1280, height: 720 } },
    { layout: 'phone', viewport: PHONE },
]) {
    test.describe(layout, () => {
        test.use({ viewport })

        test('`/` opens the settings', async ({ page }) => {
            await login(page, { startAt: '/' })
            // the address is the subject: `/` sends the person on to the address of the settings
            await expect(page).toHaveURL(/\/a\/settings$/)
            await expect(page.getByTestId('settings-index')).toBeVisible()
        })
    })
}
