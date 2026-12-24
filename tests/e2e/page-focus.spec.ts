// After a change of page, the focus is on the main heading of the new page, or else on its main region. `page-focus.test.ts` of
// core has the cases that need another order of events.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import {
    login,
    navigateToPackage,
    openSettings,
    openSettingsItem,
    openUserMenu,
    PHONE,
    settingsLink,
} from './helpers'
import { createForm, formRow, openFormsSettings } from './web-forms-helpers'

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const main = (page: Page) => page.getByRole('main')
const settings = (page: Page) => page.getByTestId('settings-index')
const profileLink = (page: Page) => settingsLink(page, 'Profile')
const activeTag = (page: Page) => page.evaluate(() => document.activeElement?.tagName)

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
            await expect(book('two')).toBeFocused()

            await book('two?size=large').press('Enter')
            await expect(page).toHaveURL(/shelf\/two\?size=large$/)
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
            expect(await activeTag(page)).toBe('BODY')

            await page.goto('/')
            await expect(page.getByTestId('shortcutstub-landing')).toBeVisible()
            expect(await activeTag(page)).toBe('BODY')
        })
    })
}
