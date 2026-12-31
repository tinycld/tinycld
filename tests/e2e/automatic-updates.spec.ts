// Settings → Automatic updates. A test that writes has a server of its own: the settings are of the server. A test
// server runs no update, so the last update has unit tests only (`lib/operator/last-update.test.ts`).
import type { Page } from '@playwright/test'
import { askForProof } from './ask-for-proof'
import { withSettings } from './harness/operator-settings'
import { expect, test } from './harness/test'
import {
    login,
    loginAs,
    openSettings,
    openSettingsItem,
    PHONE,
    TEST_USER_PASSWORD,
} from './helpers'
import { isDryRun, SETTINGS_ROUTE, watchSettingWrites } from './operator-writes'

const ZONE = 'Europe/Berlin'
const FIXED = 'This setting cannot be changed in the app.'
const DEPLOYMENT = 'The configuration of the server sets this value. Change it there.'

test.use({ timezoneId: ZONE })

const autoSwitch = (page: Page) => page.getByTestId('updates-auto')
const start = (page: Page) => page.getByTestId('updates-start')
const end = (page: Page) => page.getByTestId('updates-end')
const zone = (page: Page) => page.getByTestId('updates-time-zone')
const save = (page: Page) => page.getByTestId('updates-save')

/** The button is also disabled while the save runs, so its text says when the save ended. */
async function saved(page: Page): Promise<void> {
    await expect(save(page)).toBeDisabled()
    await expect(save(page)).toHaveText('Save')
}

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`the owner turns automatic updates on and off, at ${viewport.width} px`, async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        const writes = watchSettingWrites(page)
        await page.setViewportSize(viewport)
        await login(page, { startAt: server.url })
        await openSettingsItem(page, 'Automatic updates')
        await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'false')
        await expect(start(page)).toHaveValue('03:00')
        await expect(end(page)).toHaveValue('05:00')
        // Nobody chose a zone yet, so the form has the one of this device
        await expect(zone(page)).toHaveValue(ZONE)
        await expect(page.getByTestId('updates-none')).toBeVisible()
        await expect(save(page)).toBeDisabled()

        await end(page).fill('03:30')
        await save(page).click()
        await expect(page.getByText('The time must be 60 minutes or more.')).toBeVisible()
        expect(writes).toEqual([])

        // The form moves the focus to the wrong field just after its text, so that field comes first: a text for another
        // one would go into it
        await expect(end(page)).toBeFocused()
        await end(page).fill('01:00')
        await start(page).fill('23:30')
        await expect(end(page)).toHaveValue('01:00')
        await autoSwitch(page).click()
        // The server asks for the password again, and the save then goes on
        await askForProof(page, `${SETTINGS_ROUTE}/*`)
        await save(page).click()
        await page.getByTestId('reauth-password').fill(TEST_USER_PASSWORD)
        await page.getByTestId('reauth-submit').click()
        await saved(page)
        // The first write is the one that the server refused
        expect(writes).toEqual([
            'upgrades.window',
            'upgrades.window',
            'upgrades.timeZone',
            'upgrades.auto',
        ])

        await page.reload()
        await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'true')
        await expect(start(page)).toHaveValue('23:30')
        await expect(end(page)).toHaveValue('01:00')
        await expect(zone(page)).toHaveValue(ZONE)

        writes.length = 0
        await autoSwitch(page).click()
        await save(page).click()
        await saved(page)
        await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'false')
        expect(writes).toEqual(['upgrades.auto'])
        const width = await page.evaluate(() => document.documentElement.scrollWidth)
        expect(width).toBe(viewport.width)
    })
}

const LEFT_OFF = 'Automatic updates are off until you save again.'

/** The page reads its values again when the user comes back to it. */
async function readAgain(page: Page): Promise<void> {
    const answer = page.waitForResponse(response => response.url().endsWith(SETTINGS_ROUTE))
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await answer
}

/** Updates on, with the zone of London. */
async function turnOn(page: Page, url: string): Promise<void> {
    await login(page, { startAt: url })
    await openSettingsItem(page, 'Automatic updates')
    // The server takes a name only with its own letters
    await zone(page).fill('europe/london')
    await autoSwitch(page).click()
    await save(page).click()
    await saved(page)
    await expect(zone(page)).toHaveValue('Europe/London')
}

test('a value that the server refuses writes nothing', async ({ page, startSecondServer }) => {
    const server = await startSecondServer()
    const writes = watchSettingWrites(page)
    await turnOn(page, server.url)
    writes.length = 0
    await page.route(`**${SETTINGS_ROUTE}/upgrades.timeZone`, route =>
        route.fulfill({
            status: 400,
            json: { error: { code: 'invalid_value', message: 'refused' } },
        })
    )
    await end(page).fill('06:00')
    await zone(page).fill('Europe/Paris')
    await save(page).click()
    await expect(page.getByText('The server does not accept this value.')).toBeVisible()
    await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByText(LEFT_OFF)).toHaveCount(0)
    expect(writes).toEqual([])
})

test('a failed last write leaves the updates off, and the next save turns them on', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const writes = watchSettingWrites(page)
    await turnOn(page, server.url)
    writes.length = 0
    let isFailed = false
    await page.route(`**${SETTINGS_ROUTE}/upgrades.auto`, route => {
        if (isFailed || !route.request().postData()?.includes('"value":"on"'))
            return route.continue()
        isFailed = true
        return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no' } } })
    })
    await end(page).fill('06:00')
    await zone(page).fill('Europe/Paris')
    await save(page).click()
    await expect(page.getByText(LEFT_OFF)).toBeVisible()
    await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'true')
    await expect(save(page)).toBeEnabled()

    writes.length = 0
    await save(page).click()
    await saved(page)
    await expect(page.getByText(LEFT_OFF)).toHaveCount(0)
    expect(writes).toEqual(['upgrades.auto'])
    await page.reload()
    await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'true')
    await expect(end(page)).toHaveValue('06:00')
    await expect(zone(page)).toHaveValue('Europe/Paris')
})

test('a lost answer of the last write says nothing, and the switch then turns the updates off', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const writes = watchSettingWrites(page)
    await turnOn(page, server.url)
    let isLost = false
    await page.route(`**${SETTINGS_ROUTE}/upgrades.auto`, async route => {
        if (isLost || !route.request().postData()?.includes('"value":"on"')) return route.continue()
        isLost = true
        // The server has the value, and the page gets no answer
        await route.fetch()
        return route.abort()
    })
    await end(page).fill('06:00')
    await zone(page).fill('Europe/Paris')
    await save(page).click()
    await expect.poll(() => isLost).toBe(true)
    await expect(save(page)).toHaveText('Save')
    await expect(page.getByText(LEFT_OFF)).toHaveCount(0)

    writes.length = 0
    await autoSwitch(page).click()
    await save(page).click()
    await saved(page)
    expect(writes).toEqual(['upgrades.auto'])
    await page.reload()
    await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'false')
    await expect(end(page)).toHaveValue('06:00')
})

test('with no answer after a failure, the page says that the updates can be off', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await turnOn(page, server.url)
    let isCut = false
    await page.route(`**${SETTINGS_ROUTE}/upgrades.window`, route => {
        if (isDryRun(route.request())) return route.continue()
        isCut = true
        return route.abort()
    })
    await page.route(`**${SETTINGS_ROUTE}`, route => (isCut ? route.abort() : route.continue()))
    await end(page).fill('06:00')
    await zone(page).fill('Europe/Paris')
    await save(page).click()
    await expect(page.getByText('Automatic updates can be off now. Save again.')).toBeVisible()

    // Also with the old window and zone again, a save must turn the updates on
    await page.unrouteAll()
    await end(page).fill('05:00')
    await zone(page).fill('Europe/London')
    await expect(save(page)).toBeEnabled()
    await save(page).click()
    await saved(page)
    await page.reload()
    await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'true')
    await expect(end(page)).toHaveValue('05:00')
    await expect(zone(page)).toHaveValue('Europe/London')
})

test('a cancelled password in the middle of the writes says that the updates are off', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    const writes = watchSettingWrites(page)
    await turnOn(page, server.url)
    writes.length = 0
    await askForProof(page, `${SETTINGS_ROUTE}/upgrades.window`)
    await end(page).fill('06:00')
    await zone(page).fill('Europe/Paris')
    await save(page).click()
    await page.getByTestId('reauth-password').waitFor()
    // The user comes back from another tab, and the page reads the settings while the updates are off
    await readAgain(page)
    await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'false')
    await page.keyboard.press('Escape')
    await expect(page.getByText(LEFT_OFF)).toBeVisible()
    await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'true')

    writes.length = 0
    await save(page).click()
    await saved(page)
    await expect(page.getByText(LEFT_OFF)).toHaveCount(0)
    expect(writes).toEqual(['upgrades.window', 'upgrades.timeZone', 'upgrades.auto'])
    await page.reload()
    await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'true')
})

test('the text goes when another device turns the updates on', async ({
    page,
    startSecondServer,
    browser,
}) => {
    const server = await startSecondServer()
    await turnOn(page, server.url)
    // The page keeps its old value: the read after the failure does not come
    let isCut = false
    await page.route(`**${SETTINGS_ROUTE}/upgrades.window`, route => {
        if (isDryRun(route.request())) return route.continue()
        isCut = true
        return route.abort()
    })
    await page.route(`**${SETTINGS_ROUTE}`, route => (isCut ? route.abort() : route.continue()))
    await end(page).fill('06:00')
    await zone(page).fill('Europe/Paris')
    await save(page).click()
    const canBeOff = page.getByText('Automatic updates can be off now. Save again.')
    await expect(canBeOff).toBeVisible()

    const context = await browser.newContext()
    const other = await context.newPage()
    await login(other, { startAt: server.url })
    await openSettingsItem(other, 'Automatic updates')
    await expect(autoSwitch(other)).toHaveAttribute('aria-checked', 'false')
    await autoSwitch(other).click()
    await save(other).click()
    await saved(other)
    await context.close()

    await page.unrouteAll()
    await readAgain(page)
    await expect(canBeOff).toHaveCount(0)
    await expect(autoSwitch(page)).toHaveAttribute('aria-checked', 'true')
})

test('the audit log says that a setting of the server changed', async ({
    page,
    startSecondServer,
}) => {
    const server = await startSecondServer()
    await login(page, { startAt: server.url })
    await openSettingsItem(page, 'Automatic updates')
    await autoSwitch(page).click()
    await save(page).click()
    await saved(page)
    await openSettingsItem(page, 'Audit log')
    await page.getByTestId('audit-tab-sign-ins').click()
    const changed = page
        .getByTestId('auth-event')
        .filter({ hasText: 'Server setting changed' })
        .filter({ hasText: 'Setting: Automatic updates · off → on' })
    await expect(changed).toBeVisible()
})

test('a value of the configuration of the server shows, and cannot be changed', async ({
    page,
    startSecondServer,
}) => {
    const server = await withSettings({ FERROBASE_UPGRADES_AUTO: 'on' }, () => startSecondServer())
    const writes = watchSettingWrites(page)
    await login(page, { startAt: server.url })
    await openSettingsItem(page, 'Automatic updates')
    await expect(page.getByTestId('updates-auto-value')).toHaveText('On')
    await expect(page.getByText(DEPLOYMENT)).toBeVisible()
    await expect(autoSwitch(page)).toHaveCount(0)
    // The updates are on, so the form has the zone that is in use, and not the one of this device
    await expect(zone(page)).toHaveValue('UTC')
    await start(page).fill('02:00')
    await save(page).click()
    await saved(page)
    expect(writes).toEqual(['upgrades.window'])
})

// The answer is made up: a test server holds no setting above itself. It proves what the screen does with such an
// answer, and not that a server of that kind gives it.
test('settings that the app cannot change have one note', async ({ page }) => {
    await page.route(`**${SETTINGS_ROUTE}`, async route => {
        const response = await route.fetch()
        const { keys } = await response.json()
        const held = keys.map((entry: object) => ({ ...entry, writable: false, lock: null }))
        await route.fulfill({ response, json: { keys: held } })
    })
    await login(page, { startAt: '/a/settings/updates' })
    await expect(page.getByText(FIXED)).toHaveCount(1)
    await expect(page.getByTestId('updates-auto-value')).toHaveText('Off')
    await expect(page.getByTestId('updates-window-value')).toHaveText('03:00 to 05:00')
    await expect(autoSwitch(page)).toHaveCount(0)
    await expect(start(page)).toHaveCount(0)
    await expect(save(page)).toHaveCount(0)
})

test('a list of updates that does not load does not hide the switch', async ({ page }) => {
    await page.route('**/api/ferrobase/v1/operator/runs?*', route =>
        route.fulfill({ status: 400, json: { error: { code: 'invalid_request', message: 'no' } } })
    )
    await login(page, { startAt: '/a/settings/updates' })
    await expect(page.getByTestId('updates-last-failure')).toBeVisible()
    await expect(autoSwitch(page)).toBeVisible()
})

test('an admin has no link, and the page refuses', async ({ page, newMember }) => {
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password, { startAt: '/a/settings/updates' })
    await expect(page.getByText('Only the owner can change this.')).toBeVisible()
    await expect(autoSwitch(page)).toHaveCount(0)
    await openSettings(page)
    await expect(page.getByTestId('settings-link-org-branding')).toBeVisible()
    await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
    await expect(page.getByTestId('settings-link-system-updates')).toHaveCount(0)
})
