// The name and the logo of the organization on the screens of the shell. The seed gives the organization a logo.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { appShell, login, openUserMenu, PHONE } from './helpers'

test.use({ seedEnv: 'test-branding' })

const NAME = 'Test Organization'
const LOGO = /\/api\/files\/\w+$/

const signInLogo = (page: Page) => page.getByTestId('sign-in-org').getByTestId('org-logo')
const railLogo = (page: Page) => page.getByTestId('nav-home').getByTestId('org-logo')
const drawerLogo = (page: Page) => page.getByTestId('more-drawer').getByTestId('org-logo')

/** The picture is loaded, and the seeded crop shows its top right quarter. */
async function expectPicture(logo: Locator, size: number): Promise<void> {
    const box = logo.getByTestId('org-logo-image')
    const image = box.locator('img')
    await expect(image).toHaveAttribute('src', LOGO)
    await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0)
    await expect(box).toHaveCSS('width', `${2 * size}px`)
    await expect(box).toHaveCSS('left', `-${size}px`)
}

test('the logo shows before the sign-in, in the rail and in the More drawer', async ({ page }) => {
    await page.goto('/')
    await expectPicture(signInLogo(page), 44)
    await login(page)
    await expectPicture(railLogo(page), 32)
    await expect(page.getByRole('link', { name: 'Organization home', exact: true })).toBeVisible()

    await page.setViewportSize(PHONE)
    await openUserMenu(page)
    await expectPicture(drawerLogo(page), 28)
    await expect(page.getByTestId('more-drawer').getByText(NAME, { exact: true })).toBeVisible()
})

test('a logo that does not load gives the initials of the name', async ({ page }) => {
    await page.route(LOGO, route => route.fulfill({ status: 404 }))
    await page.goto('/')
    await expect(signInLogo(page)).toHaveText('TO')
    await login(page)
    await expect(railLogo(page)).toHaveText('TO')
})

/** The answer of a server whose organization has other values. */
async function answerWith(page: Page, org: Record<string, string | null>): Promise<void> {
    await page.route('**/api/core/public-config', async route => {
        const response = await route.fetch()
        await route.fulfill({ response, json: { ...(await response.json()), org } })
    })
}

test('a logo with no name is the one of "Organization"', async ({ page }) => {
    await answerWith(page, { name: null, logoUrl: '/api/files/none', logoCrop: null })
    await page.goto('/')
    await expect(signInLogo(page)).toHaveAccessibleName('Organization')
    await login(page)
    await expect(page).toHaveTitle('TinyCld: Settings')
})

test('an organization with no name and no logo leaves the icon in the rail', async ({ page }) => {
    await answerWith(page, { name: null, logoUrl: null, logoCrop: null })
    await login(page)
    await expect(page.getByTestId('nav-home').locator('svg')).toBeVisible()
    await expect(page.getByTestId('org-logo')).toHaveCount(0)
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('a long name does not push the form off the screen', async ({ page }) => {
        await answerWith(page, { name: 'Harbor '.repeat(36), logoUrl: null, logoCrop: null })
        await page.goto('/')
        await expect(signInLogo(page)).toBeVisible()
        await expect(page.getByTestId('login-submit')).toBeInViewport({ ratio: 1 })
        await login(page)
        await openUserMenu(page)
        await expect(drawerLogo(page)).toBeVisible()
        await expect(page.getByRole('button', { name: 'Close menu' })).toBeInViewport({ ratio: 1 })
        await expect(appShell(page)).toBeVisible()
    })
})
