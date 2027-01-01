// Settings → Backups. A test that writes has a server of its own. A test server does not give the list of the sets (it
// answers `unavailable_here`) and makes no set. So each test of the list gives the answer in the browser in place of the
// server: it covers only the screen, and no test here proves the list of a real server.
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
import { changeSettings, SETTINGS_ROUTE, watchSettingWrites } from './operator-writes'

const PENDING = 'Restart the server to use the new value.'
const DEPLOYMENT = 'The configuration of the server sets this value. Change it there.'
const BACKUPS_ROUTE = '**/api/ferrobase/v1/operator/backups*'

const input = (page: Page, name: string) => page.getByTestId(`backup-${name}`)
const save = (page: Page) => page.getByTestId('backup-save')

const noSets = (page: Page) =>
    page.route(BACKUPS_ROUTE, route => route.fulfill({ json: { sets: [] } }))

async function choose(page: Page, name: string, value: string): Promise<void> {
    await input(page, name).click()
    await page.getByTestId(`backup-${name}-${value}`).click()
}

async function saved(page: Page): Promise<void> {
    await expect(save(page)).toBeDisabled()
    await expect(save(page)).toHaveText('Save')
}

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`the owner sets the hours and an S3 place, at ${viewport.width} px`, async ({
        page,
        startSecondServer,
    }) => {
        const key = Buffer.alloc(32, 7).toString('base64url')
        const server = await withSettings({ FERROBASE_BACKUP_KEY: key }, () => startSecondServer())
        const writes = watchSettingWrites(page)
        await noSets(page)
        await page.setViewportSize(viewport)
        await login(page, { startAt: server.url })
        await openSettingsItem(page, 'Backups')
        await expect(page.getByText('No backup yet.')).toBeVisible()
        await expect(save(page)).toBeDisabled()

        await choose(page, 'schedule', 'week')
        await choose(page, 'day', '6')
        await input(page, 'time').fill('25:00')
        await save(page).click()
        await expect(page.getByText('Write a time from 00:00 to 23:59.')).toBeVisible()
        expect(writes).toEqual([])
        // The form moves the focus to the wrong input in a timer, so the test waits for it
        await expect(input(page, 'time')).toBeFocused()
        await input(page, 'time').fill('02:30')
        await input(page, 'keep').fill('30')
        await choose(page, 'target', 's3')
        await save(page).click()
        await expect(page.getByText('Write the address of the S3 service.')).toBeVisible()
        await expect(input(page, 'endpoint')).toBeFocused()
        await input(page, 'endpoint').fill('https://s3.example.org')
        await input(page, 'bucket').fill('crew-backups')
        await input(page, 'accessKeyId').fill('AKEXAMPLE')
        // S3 with hours needs the secret, and nothing is written without it
        await save(page).click()
        await expect(page.getByText('This value is necessary for another setting.')).toBeVisible()
        expect(writes).toEqual([])
        await expect(input(page, 'secretAccessKey')).toBeFocused()
        await input(page, 'secretAccessKey').fill('secret-of-the-test')
        await askForProof(page, `${SETTINGS_ROUTE}/*`)
        await save(page).click()
        await page.getByTestId('reauth-password').fill(TEST_USER_PASSWORD)
        await page.getByTestId('reauth-submit').click()
        await saved(page)
        await expect(page.getByText(PENDING)).toBeVisible()

        await page.reload()
        await expect(input(page, 'time')).toHaveValue('02:30')
        await expect(input(page, 'bucket')).toHaveValue('crew-backups')
        await expect(input(page, 'secretAccessKey')).toHaveValue('')
        await expect(input(page, 'secretAccessKey-state')).toHaveText('Set')
        const width = await page.evaluate(() => document.documentElement.scrollWidth)
        expect(width).toBe(viewport.width)

        await choose(page, 'schedule', 'never')
        await choose(page, 'target', 'local')
        await save(page).click()
        await saved(page)
        await page.reload()
        await expect(input(page, 'time')).toHaveCount(0)
        await expect(input(page, 'schedule')).toContainText('Never')
    })
}

test('a refused value shows on its input', async ({ page }) => {
    await page.route(`**${SETTINGS_ROUTE}/backup.s3.bucket`, route => {
        const message =
            'the setting backup.s3.bucket does not pass its check: backup.s3.bucket not_valid'
        return route.fulfill({
            status: 400,
            json: { error: { code: 'invalid_value', message } },
        })
    })
    await login(page, { startAt: '/a/settings/backups' })
    await input(page, 'bucket').fill('crew-backups')
    await save(page).click()
    await expect(page.getByText('The server does not accept this value.')).toBeVisible()
    await expect(input(page, 'bucket')).toHaveAttribute('aria-invalid', 'true')
})

test('a value of the configuration of the server shows, and cannot be changed', async ({
    page,
    startSecondServer,
}) => {
    const server = await withSettings({ FERROBASE_BACKUP_KEEP: '3' }, () => startSecondServer())
    await login(page, { startAt: server.url })
    await openSettingsItem(page, 'Backups')
    await expect(page.getByTestId('backup-keep-value')).toHaveText('3')
    await expect(page.getByText(DEPLOYMENT)).toBeVisible()
    await expect(input(page, 'keep')).toHaveCount(0)
})

test('the need for the secret goes with the place and with the hours', async ({ page }) => {
    await noSets(page)
    const writes = watchSettingWrites(page)
    await login(page)
    await openSettingsItem(page, 'Backups')
    await choose(page, 'schedule', 'day')
    await choose(page, 'target', 's3')
    await input(page, 'endpoint').fill('https://s3.example.org')
    await input(page, 'bucket').fill('crew-backups')
    await input(page, 'accessKeyId').fill('AKEXAMPLE')
    const needed = page.getByText('This value is necessary for another setting.')
    await save(page).click()
    await expect(needed).toBeVisible()
    await choose(page, 'target', 'local')
    await expect(needed).toHaveCount(0)

    await choose(page, 'target', 's3')
    await save(page).click()
    await expect(needed).toBeVisible()
    await choose(page, 'schedule', 'never')
    await expect(needed).toHaveCount(0)
    expect(writes).toEqual([])
})

test('a value that the app cannot change shows the default in use', async ({ page }) => {
    await noSets(page)
    await changeSettings(page, setting => ({ ...setting, writable: false }))
    await login(page)
    await openSettingsItem(page, 'Backups')
    await expect(input(page, 'target-value')).toHaveText('On the disk of the server')
    await expect(input(page, 'pathStyle-value')).toHaveText('Off')
})

test('an admin sees the backups, and no setting', async ({ page, newMember }) => {
    const { email, password } = await newMember('admin')
    await noSets(page)
    await loginAs(page, email, password)
    await openSettings(page)
    await expect(page.getByTestId('settings-link-system-mail')).toHaveCount(0)
    await openSettingsItem(page, 'Backups')
    await expect(page.getByText('No backup yet.')).toBeVisible()
    await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
    await expect(input(page, 'schedule')).toHaveCount(0)
    await expect(save(page)).toHaveCount(0)
    await openSettings(page)
    await expect(page.getByTestId('settings-link-backups')).toBeVisible()
    for (const id of ['system-mail', 'system-error-reports', 'system-packages']) {
        await expect(page.getByTestId(`settings-link-${id}`)).toHaveCount(0)
    }
})

const SETS = {
    target: [
        { id: 'a', kind: 'scheduled', at: Date.UTC(2026, 11, 14, 12), bytes: 1536, blobs: 2 },
        { id: 'b', kind: 'manual', at: Date.UTC(2026, 11, 15, 12), bytes: 2048, blobs: 1 },
    ],
    'pre-migration': [
        { id: 'c', kind: 'pre-migration', at: Date.UTC(2026, 11, 13, 12), bytes: 1024, blobs: 0 },
    ],
}

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`lists each set with its time, size and kind, at ${viewport.width} px`, async ({
        page,
    }) => {
        await page.route(BACKUPS_ROUTE, route => {
            const from = new URL(route.request().url()).searchParams.get('from')
            const sets = from === 'pre-migration' ? SETS['pre-migration'] : SETS.target
            return route.fulfill({ json: { sets } })
        })
        await login(page)
        await openSettingsItem(page, 'Backups')
        await page.setViewportSize(viewport)
        const rows = page.getByTestId('backup-set')
        await expect(rows).toHaveCount(3)
        await expect(rows.nth(0)).toContainText('By hand')
        await expect(rows.nth(0)).toContainText('2.0 KB')
        await expect(rows.nth(0)).toContainText('2026')
        await expect(rows.nth(1)).toContainText('Scheduled')
        await expect(rows.nth(2)).toContainText('Before a change of the database')
        const width = await page.evaluate(() => document.documentElement.scrollWidth)
        expect(width).toBe(viewport.width)
    })
}

const HOUR_MS = 3_600_000

for (const [what, hours, text] of [
    ['a new backup', [30, 3], 'Last backed up 3h ago'],
    ['an old backup', [24 * 8], /^Last backed up .+, more than 7 days ago\.$/],
    ['only a set from before a change of the database', [], 'No backup yet.'],
] as const) {
    test(`says when the last backup was: ${what}`, async ({ page }) => {
        await page.route(BACKUPS_ROUTE, route => {
            const isTarget =
                new URL(route.request().url()).searchParams.get('from') !== 'pre-migration'
            const sets = hours.map(ago => ({
                id: `set-${ago}`,
                kind: 'scheduled',
                at: Date.now() - ago * HOUR_MS,
                bytes: 1024,
                blobs: 0,
            }))
            // Newer than each backup, and no backup
            const before = { ...SETS['pre-migration'][0], at: Date.now() }
            return route.fulfill({ json: { sets: isTarget ? sets : [before] } })
        })
        await login(page)
        await openSettingsItem(page, 'Backups')
        await expect(page.getByTestId('backup-last')).toHaveText(text)
        await expect(page.getByTestId('backup-set')).toHaveCount(hours.length + 1)
    })
}

test('does not say when the last backup was after the list fails', async ({ page }) => {
    let isBroken = false
    await page.route(BACKUPS_ROUTE, route => {
        if (isBroken) return route.fulfill({ status: 500, json: {} })
        return route.fulfill({ json: { sets: SETS.target } })
    })
    await login(page)
    await openSettingsItem(page, 'Backups')
    await expect(page.getByTestId('backup-last')).toBeVisible()
    isBroken = true
    await openSettings(page)
    await openSettingsItem(page, 'Backups')
    await expect(page.getByTestId('backup-sets-failure')).toBeVisible()
    await expect(page.getByTestId('backup-set').first()).toBeVisible()
    await expect(page.getByTestId('backup-last')).toHaveCount(0)
})

for (const [code, status, text] of [
    [
        'backup_not_ready',
        409,
        'The server makes no scheduled backup now. It needs the backup key and a correct S3 secret, and then a restart.',
    ],
    ['unavailable_here', 503, 'This server cannot show this list in the app.'],
] as const) {
    test(`a list that answers ${code} says why`, async ({ page }) => {
        await page.route(BACKUPS_ROUTE, route =>
            route.fulfill({ status, json: { error: { code, message: 'secret-detail-7' } } })
        )
        await login(page)
        await openSettingsItem(page, 'Backups')
        await expect(page.getByText(text).first()).toBeVisible()
        await expect(page.getByTestId('backup-last')).toHaveCount(0)
        await expect(page.getByText('secret-detail-7')).toHaveCount(0)
    })
}
