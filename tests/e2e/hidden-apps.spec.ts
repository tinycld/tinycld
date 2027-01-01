// The owner turns an app off in Settings → Apps, and it goes for each person at once. The choice is one for the whole
// server, so each test has a server of its own. The rules of an app that is off are in `automation-package.spec.ts`, and
// the Apps step of the setup is in `setup-steps.spec.ts`.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { watchSaves } from './held-writes'
import {
    login,
    navigateToPackage,
    openSettings,
    openSettingsItem,
    openUserMenu,
    PHONE,
    packageScreen,
    settingsLink,
    signInAsCollaborator,
} from './helpers'

const LAYOUTS = [
    { layout: 'in a wide window', options: {}, isPhone: false },
    { layout: 'on a phone', options: { viewport: PHONE }, isPhone: true },
]

const card = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true })
const nav = (page: Page) => page.getByTestId('nav-automationstub')
const turnedOff = (page: Page) => page.getByTestId('app-turned-off')
const topic = (page: Page) =>
    page.getByTestId('help-topics').locator('a[href$="/a/help/automationstub/gizmos"]')

async function openHelp(page: Page, isPhone: boolean) {
    if (isPhone) await openUserMenu(page)
    await page.getByTestId('nav-help').click()
    await expect(page.getByTestId('help-topics')).toBeVisible()
}

for (const { layout, options, isPhone } of LAYOUTS) {
    test.describe(layout, () => {
        test.use(options)

        test('an app that is turned off goes for a member with no new load, and comes back', async ({
            page,
            startSecondServer,
        }) => {
            const { url } = await startSecondServer()
            await login(page, { startAt: `${url}/a/settings/apps` })
            const app = card(page, 'Automation Stub')
            await expect(app).toBeChecked()
            const collaborator = await signInAsCollaborator(page, {
                startAt: `${url}/a/automationstub`,
            })
            const member = collaborator.page
            if (isPhone) await member.setViewportSize(PHONE)
            await expect(member.getByTestId('automationstub-landing')).toBeVisible()
            await member.evaluate(() => Object.assign(window, { isSameLoad: true }))

            await app.click()
            await expect(app).not.toBeChecked()
            await expect(turnedOff(member)).toContainText('This app is turned off.')
            await expect(member.getByTestId('automationstub-landing')).toHaveCount(0)
            await expect(nav(member)).toHaveCount(0)
            await expect(member.getByTestId('nav-shortcutstub')).toBeVisible()
            // Only the owner can turn it on
            await expect(turnedOff(member).getByRole('link')).toHaveText(['Go to the start page'])
            await openSettings(member)
            await expect(settingsLink(member, 'Rules')).toBeVisible()
            const labels = settingsLink(member, 'Gizmo labels', 'automationstub')
            await expect(labels).toHaveCount(0)
            await openHelp(member, isPhone)
            await expect(topic(member)).toHaveCount(0)

            await app.click()
            await expect(app).toBeChecked()
            await expect(topic(member)).toBeVisible()
            await openSettings(member)
            await expect(labels).toBeVisible()
            await navigateToPackage(member, 'automationstub', {
                waitFor: member.getByTestId('automationstub-landing'),
            })
            expect(await member.evaluate(() => 'isSameLoad' in window)).toBe(true)
            await collaborator.close()
        })

        test('the owner goes from an app that is off to the list, and turns it on', async ({
            page,
            startSecondServer,
        }) => {
            const { url } = await startSecondServer()
            await login(page, { startAt: `${url}/a/automationstub` })
            await openSettingsItem(page, 'Apps')
            await card(page, 'Automation Stub').click()
            await expect(nav(page)).toHaveCount(0)
            await page.goBack()
            await page.goBack()
            await turnedOff(page).getByRole('link', { name: 'Choose the apps that show' }).click()
            await card(page, 'Automation Stub').click()
            await expect(nav(page)).toBeVisible()
        })
    })
}

test('with each app off, by the keyboard, the start opens the settings', async ({
    page,
    startSecondServer,
}) => {
    const { url } = await startSecondServer()
    const saves = watchSaves(page)
    await login(page, { startAt: `${url}/a/settings/apps` })
    await expect(card(page, 'Shortcut Stub')).toBeVisible()
    // Not a fixed number: each new fixture package with a page is one more card
    const cards = page.getByRole('checkbox')
    const count = await cards.count()
    for (let index = 0; index < count; index++) {
        const one = cards.nth(index)
        await one.focus()
        await page.keyboard.press(index % 2 === 0 ? 'Space' : 'Enter')
        await expect(one).not.toBeChecked()
        await expect(one).toBeFocused()
    }
    await expect.poll(() => saves).toHaveLength(count)
    await expect(page.getByTestId(/^nav-.*stub$/)).toHaveCount(0)
    // full load: the test is of what the start address of this second server opens
    await page.goto(`${url}/`)
    await expect(page.getByTestId('settings-index')).toBeVisible()

    await openSettingsItem(page, 'Apps')
    await card(page, 'Note Stub').press('Space')
    await expect(page.getByTestId('nav-notestub')).toBeVisible()
    await page.getByTestId('nav-home').click()
    await expect(packageScreen(page, 'notestub')).toBeVisible()
})
