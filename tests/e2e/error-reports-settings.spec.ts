// Settings → Error reports. A test that writes has a server of its own. A test server does not start again, so no test
// here proves that reports arrive: `error-reports.spec.ts` has the reports of a server that runs with a DSN.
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
import { SETTINGS_ROUTE, watchSettingWrites } from './operator-writes'

const PENDING = 'Restart the server to use the new value.'
const DEPLOYMENT = 'The configuration of the server sets this value. Change it there.'
const DSN = 'https://abc@o1.ingest.sentry.io/42'

const dsn = (page: Page) => page.getByTestId('error-reports-dsn')
const environment = (page: Page) => page.getByTestId('error-reports-environment')
const save = (page: Page) => page.getByTestId('error-reports-save')

async function saved(page: Page): Promise<void> {
    await expect(save(page)).toBeDisabled()
    await expect(save(page)).toHaveText('Save')
}

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`the owner sets and removes the address of the reports, at ${viewport.width} px`, async ({
        page,
        startSecondServer,
    }) => {
        const server = await startSecondServer()
        const writes = watchSettingWrites(page)
        await page.setViewportSize(viewport)
        await login(page, { startAt: server.url })
        await openSettingsItem(page, 'Error reports')
        await expect(page.getByText('Each visitor of this server can read the DSN.')).toBeVisible()
        await expect(save(page)).toBeDisabled()

        await dsn(page).fill('sentry.io/42')
        await save(page).click()
        await expect(page.getByText('Write the DSN as Sentry shows it')).toBeVisible()
        expect(writes).toEqual([])

        await dsn(page).fill(DSN)
        await environment(page).fill('staging')
        await askForProof(page, `${SETTINGS_ROUTE}/*`, { ofWrite: true })
        await save(page).click()
        await page.getByTestId('reauth-password').fill(TEST_USER_PASSWORD)
        await page.getByTestId('reauth-submit').click()
        await saved(page)
        await expect(page.getByText(PENDING)).toBeVisible()
        await page.reload()
        await expect(dsn(page)).toHaveValue(DSN)
        await expect(environment(page)).toHaveValue('staging')
        const width = await page.evaluate(() => document.documentElement.scrollWidth)
        expect(width).toBe(viewport.width)

        writes.length = 0
        await dsn(page).fill('')
        await save(page).click()
        await saved(page)
        await page.reload()
        await expect(dsn(page)).toHaveValue('')
        // A removal is no PUT
        expect(writes).toEqual([])
    })
}

test('a value that the server refuses shows on its input', async ({ page }) => {
    await page.route(`**${SETTINGS_ROUTE}/pkg.core.sentryDsn`, route => {
        const message =
            'the setting pkg.core.sentryDsn does not pass its check: pkg.core.sentryDsn not_valid'
        return route.fulfill({
            status: 400,
            json: { error: { code: 'invalid_value', message } },
        })
    })
    await login(page, { startAt: '/a/settings/error-reports' })
    await dsn(page).fill(DSN)
    await save(page).click()
    await expect(page.getByText('The server does not accept this value.')).toBeVisible()
    await expect(dsn(page)).toHaveAttribute('aria-invalid', 'true')
})

test('a value of the configuration of the server shows, and cannot be changed', async ({
    page,
    startSecondServer,
}) => {
    const server = await withSettings({ FERROBASE_PKG_CORE_ENVIRONMENT: 'production-eu' }, () =>
        startSecondServer()
    )
    await login(page, { startAt: server.url })
    await openSettingsItem(page, 'Error reports')
    await expect(page.getByTestId('error-reports-environment-value')).toHaveText('production-eu')
    await expect(page.getByText(DEPLOYMENT)).toBeVisible()
    await expect(environment(page)).toHaveCount(0)
    await expect(dsn(page)).toBeVisible()
})

test('an admin has no link, and the page refuses', async ({ page, newMember }) => {
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password, { startAt: '/a/settings/error-reports' })
    await expect(page.getByText('Only the owner can change this.')).toBeVisible()
    await expect(dsn(page)).toHaveCount(0)
    await openSettings(page)
    await expect(page.getByTestId('settings-link-org-branding')).toBeVisible()
    await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
    await expect(page.getByTestId('settings-link-system-error-reports')).toHaveCount(0)
})
