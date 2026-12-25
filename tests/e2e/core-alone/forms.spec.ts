// Settings → Forms in an app with no package: the web form of core is the one kind of record.
import { expect, test } from '../harness/test'
import { login, openSettingsItem } from '../helpers'

test('does not offer a second name for a form with one kind of record', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Forms')
    await expect(page.getByTestId('forms-new')).toBeVisible()
    await expect(page.getByTestId('forms-host-heading')).toHaveCount(0)
})
