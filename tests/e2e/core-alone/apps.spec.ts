// The screens that list the apps, in an app with no package: Settings → Apps and the drawer of a member.
// `use-hidden-apps.test.ts` has the change of an app, for the owner and for a member.
import { expect, test } from '../harness/test'
import { login, loginAs, openMembers, openSettings, openSettingsItem, PHONE } from '../helpers'

const START = { startAt: '/a/settings/apps' }

test('the drawer of a member says that no app is installed', async ({ page, newMember }) => {
    const { email } = await newMember()
    await login(page)
    await openMembers(page)
    await page.getByRole('textbox', { name: 'Search members', exact: true }).fill(email)
    await page.getByTestId(`member-row-${email}`).click()
    const drawer = page.getByRole('dialog', { name: 'New User', exact: true })
    await expect(drawer).toContainText(email)
    await expect(drawer).toContainText('No apps are installed.')
})

for (const { layout, viewport } of [
    { layout: 'wide', viewport: { width: 1280, height: 720 } },
    { layout: 'phone', viewport: PHONE },
]) {
    test.describe(layout, () => {
        test.use({ viewport })

        test('the owner opens the apps, and a server with no app says so', async ({ page }) => {
            await login(page)
            await openSettingsItem(page, 'Apps')
            await expect(page.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible()
            await expect(page.getByText('No apps are installed.')).toBeVisible()
            await expect(page.getByRole('checkbox')).toHaveCount(0)

            await page.getByRole('button', { name: 'Open help' }).click()
            const drawer = page.getByRole('dialog', { name: 'Hiding apps' })
            await expect(drawer).toContainText('This app is turned off.')
        })

        for (const role of ['admin', 'member'] as const) {
            test(`a person with the role ${role} does not get the apps`, async ({
                page,
                newMember,
            }) => {
                const { email, password } = await newMember(role)
                await loginAs(page, email, password, START)
                await expect(page.getByText('Only the owner can change this.')).toBeVisible()
                await expect(page.getByText('No apps are installed.')).toHaveCount(0)

                await openSettings(page)
                await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
                await expect(page.getByTestId('settings-link-account-about')).toBeVisible()
                await expect(page.getByTestId('settings-link-system-apps')).toHaveCount(0)
            })
        }
    })
}
