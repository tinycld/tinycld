// After a change of page, the focus is on the main heading of the new page, or else on its main region. `page-focus.test.ts` of
// core has the cases that need another order of events.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { HELP_FILE, holdFile, untilIdle } from './held-files'
import {
    login,
    navigateToPackage,
    openSettings,
    openSettingsItem,
    openUserMenu,
    PHONE,
    settingsLink,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
} from './helpers'
import { createForm, formRow, openFormsSettings } from './web-forms-helpers'

declare global {
    interface Window {
        focusTrail?: string[]
    }
}

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const main = (page: Page) => page.getByRole('main')
const settings = (page: Page) => page.getByTestId('settings-index')
const profileLink = (page: Page) => settingsLink(page, 'Profile')
const activeTag = (page: Page) => page.evaluate(() => document.activeElement?.tagName)

test.describe('the More drawer of a phone', () => {
    test.use({ viewport: PHONE })

    /** Notes each element that takes the focus from now on, by its test id or its text. */
    const noteFocus = (page: Page) =>
        page.evaluate(() => {
            const trail: string[] = []
            window.focusTrail = trail
            document.addEventListener('focusin', ({ target }) => {
                const element = target as HTMLElement
                trail.push(element.dataset.testid ?? element.textContent ?? '')
            })
        })

    test('a page whose files come late gets the focus one time, and "More" does not get it', async ({
        page,
    }) => {
        const held = await holdFile(page, HELP_FILE)
        await login(page)
        await openUserMenu(page)
        await noteFocus(page)
        await page.getByTestId('nav-help').click()
        await held.arrived
        await expect(page.getByTestId('more-drawer')).toHaveCount(0)
        await held.release()
        await expect(heading(page, 'Help')).toBeFocused()
        const trail = await page.evaluate(() => window.focusTrail)
        expect(trail?.filter(name => name !== 'nav-help')).toEqual(['Help'])
    })
})

test.describe('the sidebar of a phone', () => {
    test.use({ viewport: PHONE })

    test('a sidebar that closes gives the focus back to its opener', async ({ page }) => {
        const opener = page.getByTestId('stub-open-sidebar')
        await login(page)
        await navigateToPackage(page, 'shortcutstub')
        await page.getByTestId('stub-open-desk').click()
        await opener.press('Enter')
        await page.getByTestId('stub-tray-out').focus()
        await expect(page.getByTestId('stub-tray-out')).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(page.getByTestId('package-sidebar-mounted')).toHaveCount(0)
        await expect(opener).toBeFocused()
    })
})

for (const [size, viewport] of [
    ['a desktop', { width: 1280, height: 720 }],
    ['a phone', PHONE],
] as const) {
    test.describe(`on ${size}`, () => {
        test.use({ viewport })

        test('the next Tab after a change of page reaches the page and not a bar of the frame', async ({
            page,
        }) => {
            await login(page, { startAt: '/a/help' })
            await openSettings(page)
            await expect(heading(page, 'Settings')).toBeFocused()
            await expect(heading(page, 'Settings')).toHaveCSS('outline-style', 'none')
            await page.keyboard.press('Tab')
            await expect(settings(page).getByRole('link').first()).toBeFocused()

            await profileLink(page).press('Enter')
            await expect(heading(page, 'Profile')).toBeFocused()
            await expect(page).toHaveTitle('TinyCld: Test Organization — Settings — Profile')
        })

        test('a way back gives the focus to the link that the user pressed', async ({ page }) => {
            await login(page)
            await profileLink(page).click()
            await expect(heading(page, 'Profile')).toBeFocused()
            await page.getByTestId('settings-back').click()
            await expect(profileLink(page)).toBeFocused()

            await page.goForward()
            await expect(page.getByTestId('settings-back')).toBeFocused()
            await page.goBack()
            await expect(profileLink(page)).toBeFocused()
        })

        test('a page of a package has the focus on its field, on its heading, or on its region', async ({
            page,
        }) => {
            await login(page)
            await navigateToPackage(page, 'notestub')
            await expect(heading(page, 'Notes')).toBeFocused()
            await expect(page).toHaveTitle('TinyCld: Test Organization — Note Stub')

            await navigateToPackage(page, 'automationstub')
            await expect(main(page)).toBeFocused()
            await expect(main(page)).toHaveAccessibleName(
                'TinyCld: Test Organization — Automation Stub'
            )
            await expect(main(page)).toHaveCSS('outline-style', 'none')

            await navigateToPackage(page, 'shortcutstub')
            await expect(main(page)).toBeFocused()
            await page.getByTestId('stub-open-guard').click()
            await page.getByTestId('stub-guard-open-editor').click()
            await expect(page.getByTestId('stub-guard-input')).toBeFocused()
        })

        test('a list beside its detail keeps the focus, until the detail has a heading', async ({
            page,
        }) => {
            const book = (name: string) => page.getByRole('link', { name, exact: true })
            await login(page)
            await navigateToPackage(page, 'shortcutstub')
            await page.getByTestId('stub-open-shelf').click()
            await expect(heading(page, 'Shelf')).toBeFocused()

            await book('two').press('Enter')
            await expect(page.getByTestId('stub-book')).toHaveText('two')
            await untilIdle(page)
            await expect(book('two')).toBeFocused()

            await book('two?size=large').press('Enter')
            await expect(page).toHaveURL(/shelf\/two\?size=large$/)
            await untilIdle(page)
            await expect(book('two?size=large')).toBeFocused()

            await book('titled').press('Enter')
            await expect(heading(page, 'Titled book')).toBeFocused()
        })

        test('a page that loads its data later gets the focus on its heading', async ({ page }) => {
            const name = `Focus on ${size}`
            await login(page)
            await openFormsSettings(page)
            await createForm(page, name)
            await expect(heading(page, name)).toBeFocused()
            await page.getByTestId('form-back').click()
            await formRow(page, name).click()
            await expect(heading(page, name)).toBeFocused()
        })

        test('a dialog that closes with the page leaves the focus to the page', async ({
            page,
        }) => {
            await login(page)
            await openSettingsItem(page, 'Groups')
            await page.getByRole('button', { name: 'New group' }).click()
            await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeFocused()
            await page.goBack()
            await expect(page.getByRole('dialog')).toHaveCount(0)
            await expect(settingsLink(page, 'Groups')).toBeFocused()
        })

        test('an open menu of the frame closes with the page, and the page gets the focus', async ({
            page,
        }) => {
            await login(page, { startAt: '/a/help' })
            await openSettings(page)
            await openUserMenu(page)
            await page.goBack()
            await expect(page.getByRole('menu').or(page.getByRole('dialog'))).toHaveCount(0)
            // The first page of the test: nobody pressed a link of it that is there now
            const expected =
                size === 'a phone' ? heading(page, 'Help') : page.getByTestId('nav-settings')
            await expect(expected).toBeFocused()
        })

        test('the first load moves no focus', async ({ page }) => {
            await login(page)
            await page.goto('/a/settings/profile')
            await expect(heading(page, 'Profile')).toBeVisible()
            await expect(page.getByTestId('profile-name')).toBeVisible()
            await untilIdle(page)
            expect(await activeTag(page)).toBe('BODY')

            await page.goto('/')
            await expect(page.getByTestId('shortcutstub-landing')).toBeVisible()
            await untilIdle(page)
            expect(await activeTag(page)).toBe('BODY')
        })

        test('Enter in the password field goes on to the heading of the page', async ({ page }) => {
            await page.goto('/a/settings')
            await page.getByTestId('identifier').fill(TEST_USER_EMAIL)
            await page.getByTestId('login-password').fill(TEST_USER_PASSWORD)
            await page.getByTestId('login-password').press('Enter')
            await expect(heading(page, 'Settings')).toBeFocused()
        })

        test('Enter in a sidebar goes to the new page, and a way back to the row', async ({
            page,
        }) => {
            const tray = (id: string) => page.getByTestId(`stub-tray-${id}`)
            await login(page)
            await navigateToPackage(page, 'shortcutstub')
            await page.getByTestId('stub-open-desk').click()
            await expect(heading(page, 'Tray in')).toBeFocused()

            if (size === 'a phone') await page.getByTestId('stub-open-sidebar').click()
            await tray('out').press('Enter')
            await expect(heading(page, 'Tray out')).toBeFocused()
            await page.goBack()
            // On a phone the row is in the closed sidebar
            const expected = size === 'a phone' ? heading(page, 'Tray in') : tray('out')
            await expect(expected).toBeFocused()
        })

        test('a query that opens a detail with a heading leaves the focus', async ({ page }) => {
            await login(page)
            await navigateToPackage(page, 'shortcutstub')
            await page.getByTestId('stub-open-desk').click()
            await expect(heading(page, 'Tray in')).toBeFocused()
            await page.getByTestId('stub-open-letter').press('Enter')
            await expect(heading(page, 'Letter one')).toBeVisible()
            await untilIdle(page)
            await expect(page.getByTestId('stub-open-letter')).toBeFocused()
        })
    })
}
