// The settings page of each role, at both sizes, and the refusal of a screen for an owner or an admin. The refusal of a
// screen for the owner only is in `core-alone/apps.spec.ts`, and the link for a superuser only in `sign-in-security.spec.ts`.
import { setPackageAccess } from './harness/accounts'
import { expect, test } from './harness/test'
import { login, loginAs, openSettings, openSettingsItem, PHONE, settingsLink } from './helpers'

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
            await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
            await expect(heading('Organization')).toHaveCount(role === 'owner' ? 1 : 0)
            await expect(heading('System')).toHaveCount(role === 'owner' ? 1 : 0)
            await expect(page.getByTestId('settings-link-account-security')).toBeVisible()
            // The server gives a guest no rule
            await expect(page.getByTestId('settings-link-account-rules')).toHaveCount(
                role === 'guest' ? 0 : 1
            )

            await page.getByTestId('settings-link-account-about').click()
            await expect(page.getByRole('heading', { name: 'About' })).toBeVisible()
            await expect(page.getByTestId('about-server')).toContainText(new URL(server.url).host)
            await expect(page.getByTestId('about-version')).toContainText(
                /\d+\.\d+\.\d+ \([0-9a-f]{7}\)$/
            )
            await expect(page.getByRole('link', { name: 'Privacy policy' })).toBeVisible()
            await expect(page.getByRole('link', { name: 'Source code (AGPL-3.0)' })).toBeVisible()

            await page.getByTestId('settings-back').click()
            await expect(index).toBeVisible()

            // The group has the same text as the link
            await openSettingsItem(page, 'About')
            await expect(page.getByTestId('about-version')).toBeVisible()
        })

        test(`the panels of a package for the role ${role}, ${layout}`, async ({
            page,
            server,
            newMember,
        }) => {
            if (viewport) await page.setViewportSize(viewport)
            if (role === 'owner') {
                await login(page)
            } else {
                const { id, email, password } = await newMember(role)
                // Without it, a guest has no access to a package, and no panel of it
                if (role === 'guest') await setPackageAccess(server, id, 'automationstub', 'full')
                await loginAs(page, email, password)
            }
            await openSettings(page)
            await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
            await expect(settingsLink(page, 'Gizmo labels', 'automationstub')).toBeVisible()
            await expect(settingsLink(page, 'Gizmo shelves', 'automationstub')).toHaveCount(
                role === 'owner' ? 1 : 0
            )
            await settingsLink(page, 'Gizmo labels', 'automationstub').click()
            await expect(page.getByTestId('gizmo-labels')).toBeVisible()
        })
    }
}

test('the settings page stops its wait for a role that does not load', async ({ page }) => {
    const held = Promise.withResolvers<void>()
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(async message => {
            const { t, id, collection } = JSON.parse(String(message))
            if (t !== 'sub' || collection !== 'users') {
                server.send(message)
                return
            }
            await held.promise
            // In place of the server: no rule of it refuses this read
            socket.send(JSON.stringify({ t: 'error', id, code: 'forbidden', message: 'no' }))
        })
    })
    await login(page)
    await openSettings(page)
    const loading = page.getByTestId('settings-role-loading')
    await expect(loading).toHaveAttribute('aria-busy', 'true')
    held.resolve()
    await expect(loading).toHaveCount(0)
    await expect(page.getByTestId('settings-link-account-about')).toBeVisible()
    await expect(page.getByTestId('settings-link-org-branding')).toHaveCount(0)
})

test('a screen whose role does not load says so, and loads after another try', async ({ page }) => {
    let isRefused = true
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const { t, id, collection } = JSON.parse(String(message))
            if (!isRefused || t !== 'sub' || collection !== 'users') {
                server.send(message)
                return
            }
            // In place of the server: no rule of it refuses this read
            socket.send(JSON.stringify({ t: 'error', id, code: 'forbidden', message: 'no' }))
        })
    })
    await login(page, { startAt: '/a/settings/organization' })
    const failure = page.getByTestId('settings-role-failure')
    await expect(failure.getByRole('alert')).toHaveText('This page did not load.')
    await expect(page.getByTestId('org-name-input')).toHaveCount(0)

    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByTestId('org-name-input')).toHaveValue('Test Organization')
    await expect(failure).toHaveCount(0)
})

for (const role of ['member', 'guest'] as const) {
    test(`a ${role} does not open the branding at its address`, async ({ page, newMember }) => {
        const { email, password } = await newMember(role)
        await loginAs(page, email, password, { startAt: '/a/settings/organization' })
        await expect(page.getByText('Only an owner or admin can change this.')).toBeVisible()
        await expect(page.getByTestId('org-name-input')).toHaveCount(0)
        await expect(page.getByTestId('brand-color-input')).toHaveCount(0)
    })
}
