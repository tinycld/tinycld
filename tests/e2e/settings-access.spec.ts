// The settings page of each role, at both sizes, and the refusal of a screen for an owner or an admin. No screen of core
// is for the owner only yet, so the group System has no case with a link.
import { expect, test } from './harness/test'
import { login, loginAs, openSettings, openSettingsItem, PHONE } from './helpers'

const SIZES = [
    { layout: 'wide', viewport: null },
    { layout: 'phone', viewport: PHONE },
]

for (const { layout, viewport } of SIZES) {
    for (const role of ['owner', 'member', 'guest'] as const) {
        test(`the settings of the role ${role}, ${layout}`, async ({ page, server, newMember }) => {
            if (viewport) await page.setViewportSize(viewport)
            if (role === 'owner') {
                await login(page)
            } else {
                const { email, password } = await newMember(role)
                await loginAs(page, email, password)
            }
            await openSettings(page)
            const index = page.getByTestId('settings-index')
            // By role: the group About has a link with the same text
            const heading = (name: string) => index.getByRole('heading', { name, exact: true })
            await expect(heading('About')).toBeVisible()
            // Until the role is known, the page has only the groups for each role
            await expect(index).toHaveAttribute('aria-busy', 'false')
            await expect(heading('Organization')).toHaveCount(role === 'owner' ? 1 : 0)
            if (role !== 'owner') await expect(heading('System')).toHaveCount(0)

            await page.getByTestId('settings-link-account-about').click()
            await expect(page.getByRole('heading', { name: 'About' })).toBeVisible()
            await expect(page.getByTestId('about-server')).toContainText(new URL(server.url).host)
            await expect(page.getByTestId('about-version')).toContainText(/\d+\.\d+\.\d+/)
            await expect(page.getByRole('link', { name: 'Privacy policy' })).toBeVisible()
            await expect(page.getByRole('link', { name: 'Source code (AGPL-3.0)' })).toBeVisible()

            await page.getByTestId('settings-back').click()
            await expect(index).toBeVisible()

            // The group has the same text as the link
            await openSettingsItem(page, 'About')
            await expect(page.getByTestId('about-version')).toBeVisible()
        })
    }
}

for (const role of ['member', 'guest'] as const) {
    test(`a ${role} does not open the branding at its address`, async ({ page, newMember }) => {
        const { email, password } = await newMember(role)
        await loginAs(page, email, password, { startAt: '/a/settings/organization' })
        await expect(page.getByText('Only an owner or admin can change this.')).toBeVisible()
        await expect(page.getByTestId('org-name-input')).toHaveCount(0)
        await expect(page.getByTestId('brand-color-input')).toHaveCount(0)
    })
}
