// The circle of the signed-in user, with no picture. No screen uploads one yet, so the picture, the emoji and a chosen
// color are not covered here: the profile screen brings them. The rules of the fields are in
// packages/core/server/schema.test.ts.
import type { Page } from '@playwright/test'
import { AVATAR_COLORS } from '@tinycld/core/shared/lib/avatar'
import { expect, test } from './harness/test'
import { login, openUserMenu, PHONE } from './helpers'

const avatar = (page: Page) => page.getByRole('img', { name: 'Test User', exact: true })

const backgroundOf = (page: Page) =>
    avatar(page).evaluate(circle => getComputedStyle(circle).backgroundColor)

/** The colors of `global.css`, as the browser gives the background of an element. */
const palette = (page: Page) =>
    page.evaluate(names => {
        const probe = document.createElement('div')
        document.body.append(probe)
        const colors = names.map(name => {
            probe.style.backgroundColor = `var(--color-avatar-${name})`
            return getComputedStyle(probe).backgroundColor
        })
        probe.remove()
        return colors
    }, AVATAR_COLORS)

test('the account menu shows the initials and the color of the user', async ({ page }) => {
    await login(page)
    const trigger = page.getByRole('button', { name: 'User menu', exact: true })
    await expect(trigger.getByTestId('current-user-avatar')).toHaveText('TU')
    const colors = await palette(page)
    expect(new Set(colors).size).toBe(AVATAR_COLORS.length)
    const color = await backgroundOf(page)
    expect(colors).toContain(color)

    // The phone has the same person in the More drawer
    await page.setViewportSize(PHONE)
    await openUserMenu(page)
    const drawer = page.getByTestId('more-drawer')
    await expect(drawer.getByTestId('current-user-avatar')).toHaveText('TU')
    expect(await backgroundOf(page)).toBe(color)
})
