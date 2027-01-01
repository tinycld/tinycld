// The shortcuts of the shell, and what the rail takes from the manifest of a package. `shortcutstub` is a fixture
// package: `pnpm run e2e` links it, so that this spec needs no feature. Its entry in `core.packageKey` gives it the
// keys `t u`.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import {
    appShell,
    login,
    loginAs,
    memberSearch,
    navigateToPackage,
    openMembers,
    packageScreen,
} from './helpers'
import { manageAccess } from './package-access-steps'

const helpDialog = (page: Page) => page.getByRole('dialog', { name: 'Keyboard shortcuts' })
const keyLine = (page: Page) => helpDialog(page).getByText('Go to Shortcut Stub', { exact: true })

async function openHelp(page: Page) {
    // With Shift, as a person types a `?`
    await page.keyboard.press('Shift+?')
    await expect(helpDialog(page)).toBeVisible()
}

async function closeHelp(page: Page) {
    await page.keyboard.press('Escape')
    await expect(helpDialog(page)).toHaveCount(0)
}

/** The key comes after a load of the entry of the package. The open help list shows it then. */
async function waitForKey(page: Page) {
    await openHelp(page)
    await expect(keyLine(page)).toBeVisible()
    await closeHelp(page)
}

async function pressPackageKey(page: Page) {
    await page.keyboard.press('t')
    await page.keyboard.press('u')
}

async function expectPackageOpen(page: Page) {
    await expect(packageScreen(page, 'shortcutstub')).toBeVisible()
    await expect(page.getByTestId('shortcutstub-landing')).toBeVisible()
}

test('? opens the list of shortcuts and Escape closes it', async ({ page }) => {
    await login(page)
    await expect(appShell(page)).toBeVisible()
    await openHelp(page)
    await closeHelp(page)
})

test('the rail shows the name and the icon of the manifest of a package', async ({ page }) => {
    await login(page)
    await navigateToPackage(page, 'shortcutstub', {
        waitFor: page.getByTestId('shortcutstub-landing'),
    })
    const item = page.getByTestId('nav-shortcutstub')
    await expect(item).toHaveAccessibleName('Shortcut Stub')
    // The first stroke of `lightbulb` of lucide.dev. A name that the app does not have gives a question mark.
    await expect(item.locator('svg path[d^="M15 14c.2-1 .7-1.7 1.5-2.5"]')).toBeVisible()
})

test('t and the letter of a package open it', async ({ page }) => {
    await login(page)
    await waitForKey(page)
    await pressPackageKey(page)
    await expectPackageOpen(page)
})

test('the help list shows the key', async ({ page }) => {
    await login(page)
    await openHelp(page)
    await expect(helpDialog(page).getByText('Navigation', { exact: true })).toBeVisible()
    const row = keyLine(page).locator('..')
    await expect(row.getByText('t', { exact: true })).toBeVisible()
    await expect(row.getByText('u', { exact: true })).toBeVisible()
})

test('a user with no access to the package has no key', async ({ page, browser, newMember }) => {
    const account = await newMember()
    const context = await browser.newContext()
    const person = await context.newPage()
    await loginAs(person, account.email, account.password)
    // The list stays open, and follows the access
    await openHelp(person)
    await expect(keyLine(person)).toBeVisible()

    const choose = await manageAccess(page, account.email)
    await choose('none')
    // This is the proof: the list reads the registry of the matcher, so no line means no key. A press of the keys adds
    // nothing, because a check for "the page did not change" can pass before the app changes the page
    await expect(helpDialog(person)).toBeVisible()
    await expect(keyLine(person)).toHaveCount(0)

    await choose('default')
    await expect(keyLine(person)).toBeVisible()
    await context.close()
})

test('the keys of a package do nothing while a dialog is open', async ({ page }) => {
    await login(page)
    await waitForKey(page)
    await openMembers(page)
    await page.getByTestId('members-invite').click()
    const email = page.getByTestId('invite-email')
    await email.fill('draft@example.com')
    // Out of the text field, where the app reads the keys
    const dialog = page.getByRole('dialog').filter({ has: email })
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).focus()
    await pressPackageKey(page)
    // The list opens over the dialog and closes again, so the app had the time to act on the two keys
    await openHelp(page)
    await closeHelp(page)
    await expect(email).toHaveValue('draft@example.com')
    await expect(packageScreen(page, 'shortcutstub')).toHaveCount(0)

    // With the dialog closed, the same keys open the package
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await pressPackageKey(page)
    await expectPackageOpen(page)
})

test('the letters in a text field open nothing', async ({ page }) => {
    await login(page)
    await waitForKey(page)
    await openMembers(page)
    await memberSearch(page).click()
    await page.keyboard.type('tu')
    await expect(memberSearch(page)).toHaveValue('tu')
    await expect(page.getByTestId('members-invite')).toBeVisible()

    // The same keys out of the field do open it
    await memberSearch(page).blur()
    await pressPackageKey(page)
    await expectPackageOpen(page)
})
