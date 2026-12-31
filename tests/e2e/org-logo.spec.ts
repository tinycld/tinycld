// The name and the logo of the organization on the screens of the shell. The seed gives the organization a logo.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import {
    appShell,
    login,
    openUserMenu,
    PHONE,
    SETTINGS_PATH,
    signInWith,
    TEST_USER_EMAIL,
    TEST_USER_NAME,
    TEST_USER_PASSWORD,
} from './helpers'
import { colorsOf, expectColors } from './pictures'

test.use({ seedEnv: 'test-branding' })

const NAME = 'Test Organization'
const LOGO = /\/api\/files\/\w+\/thumb\/256x256$/

const signInLogo = (page: Page) => page.getByTestId('sign-in-org').getByTestId('org-logo')
const railLogo = (page: Page) => page.getByTestId('nav-home').getByTestId('org-logo')
const drawerLogo = (page: Page) => page.getByTestId('more-drawer').getByTestId('org-logo')

/** The picture is loaded, and the seeded crop shows its top right quarter. */
async function expectPicture(logo: Locator, size: number): Promise<void> {
    const box = logo.getByTestId('org-logo-image')
    const image = box.locator('img')
    await expect(image).toHaveAttribute('src', LOGO)
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256)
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
    const drawer = page.getByTestId('more-drawer')
    await expect(drawer.getByText(NAME, { exact: true })).toBeVisible()
    // The texts tell the two names, so a screen reader must not hear them a second time
    await expect(drawer.getByRole('img', { name: NAME })).toHaveCount(0)
    await expect(drawer.getByRole('img', { name: TEST_USER_NAME })).toHaveCount(0)
})

test('a logo that does not load gives the initials of the name', async ({ page }) => {
    await page.route(LOGO, route => route.fulfill({ status: 404 }))
    await page.goto('/')
    await expect(signInLogo(page)).toHaveText('TO')
    await login(page)
    await expect(railLogo(page)).toHaveText('TO')

    // The initials have their color, and not the surface of a logo
    const failed = await colorsOf(railLogo(page))
    const ground = await railLogo(page).evaluate(logo => getComputedStyle(logo).backgroundColor)
    await answerWith(page, { name: NAME, logoUrl: null, logoCrop: null })
    await page.reload()
    await expect(railLogo(page)).toHaveText('TO')
    await expect(railLogo(page).getByTestId('org-logo-image')).toHaveCount(0)
    await expectColors(railLogo(page), failed)
    // With the surface below the color, the round corners would have a light edge
    await expect(railLogo(page)).toHaveCSS('background-color', ground)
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
    // full load: the first load of the test, where the sign-in form shows in place of the settings
    await page.goto(SETTINGS_PATH)
    await expect(signInLogo(page)).toHaveAccessibleName('Organization')
    // Not `login`: it loads the page again, and a request that the handler above holds then has no page to answer
    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await expect(page).toHaveTitle('TinyCld: Settings')
})

test('an organization with no name and no logo leaves the icon in the rail', async ({ page }) => {
    await answerWith(page, { name: null, logoUrl: null, logoCrop: null })
    await login(page)
    await expect(page.getByTestId('nav-home').locator('svg')).toBeVisible()
    await expect(page.getByTestId('org-logo')).toHaveCount(0)
})

const NO_ORG = 'Use your account on this server.'

for (const [answer, org, shown] of [
    ['a logo', undefined, NAME],
    ['no branding', { name: null, logoUrl: null, logoCrop: null }, NO_ORG],
    ['a failure', null, NO_ORG],
] as const) {
    test(`the sign-in form does not move after an answer with ${answer}`, async ({ page }) => {
        const held = Promise.withResolvers<void>()
        await page.route('**/api/core/public-config', async route => {
            await held.promise
            if (org === null) return route.abort()
            const response = await route.fetch()
            const json = await response.json()
            await route.fulfill({ response, json: org ? { ...json, org } : json })
        })
        // The app waits between its tries, and the test does not
        await page.clock.install()
        await page.goto('/')
        const submit = page.getByTestId('login-submit')
        await expect(submit).toBeVisible()
        await expect(page.getByTestId('sign-in-org')).toHaveText('')
        const before = await submit.boundingBox()

        held.resolve()
        await expect(async () => {
            await page.clock.fastForward(5_000)
            await expect(page.getByText(shown, { exact: true })).toBeVisible({ timeout: 100 })
        }).toPass()
        expect(await submit.boundingBox()).toEqual(before)
        // A later try of the app can still wait for its answer, which is gone when the test ends
        await page.unrouteAll({ behavior: 'wait' })
    })
}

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
