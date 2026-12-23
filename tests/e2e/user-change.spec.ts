import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import {
    appShell,
    login,
    loginAs,
    openSettingsItem,
    signInWith,
    signOut,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
} from './helpers'

declare global {
    interface Window {
        __colors?: string[]
    }
}

const frameColor = (page: Page) =>
    page.getByTestId('app-frame').evaluate(frame => getComputedStyle(frame).backgroundColor)

async function chooseTheme(page: Page, theme: 'light' | 'dark') {
    const option = page.getByTestId(`theme-${theme}`)
    await option.click()
    await expect(option).toBeChecked()
}

/** From now on, keeps each background color of the frame, one time for each frame that the browser draws. */
function recordFrameColors(page: Page) {
    return page.evaluate(() => {
        const colors: string[] = []
        window.__colors = colors
        const sample = () => {
            const frame = document.querySelector('[data-testid="app-frame"]')
            if (frame) colors.push(getComputedStyle(frame).backgroundColor)
            requestAnimationFrame(sample)
        }
        sample()
    })
}

test('the next user never sees the theme of the user before', async ({ page }) => {
    await loginAs(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD, {
        startAt: '/a/settings/appearance',
    })
    await chooseTheme(page, 'light')
    const light = await frameColor(page)
    await signOut(page)

    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await openSettingsItem(page, 'Appearance')
    await chooseTheme(page, 'dark')
    await expect.poll(() => frameColor(page)).not.toBe(light)
    const dark = await frameColor(page)
    await signOut(page)

    await recordFrameColors(page)
    await signInWith(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
    await expect(appShell(page)).toBeVisible()
    await openSettingsItem(page, 'Appearance')
    await expect(page.getByTestId('theme-light')).toBeChecked()

    const colors = await page.evaluate(() => window.__colors ?? [])
    expect(colors).toContain(light)
    expect(colors).not.toContain(dark)
})

test('no page of the user before stays for the next one', async ({ page }) => {
    await login(page, { startAt: '/a/settings' })
    await expect(page.getByTestId('shell-user')).toHaveText(TEST_USER_EMAIL)
    await signOut(page)
    await expect(page.getByTestId('app-frame')).toHaveCount(0)
    await expect(page.getByText(TEST_USER_EMAIL)).toHaveCount(0)
})
