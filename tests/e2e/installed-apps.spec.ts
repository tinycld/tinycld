// Settings → Installed apps. The list is that of the test server. A test server runs no operation on a package and has no
// package that somebody installed. So the tests of the history, and of such a package, give the answer in the browser in
// place of the server: they cover only the screen.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, loginAs, openSettings, openSettingsItem, PHONE } from './helpers'

const PACKAGES_ROUTE = '**/api/ferrobase/v1/operator/packages'
const OPS_ROUTE = '**/api/ferrobase/v1/operator/packages/ops*'

const apps = (page: Page) => page.getByTestId('installed-app')
const operations = (page: Page) => page.getByTestId('package-operation')
const more = (page: Page) => page.getByTestId('package-operations-more')

const widthOf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth)

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`the owner sees the apps of the server, at ${viewport.width} px`, async ({ page }) => {
        await login(page)
        await openSettingsItem(page, 'Installed apps')
        await page.setViewportSize(viewport)
        const core = apps(page).filter({ has: page.getByText('core', { exact: true }) })
        await expect(core).toContainText('Comes with the server')
        await expect(core).toContainText(/\d+\.\d+\.\d+/)
        await expect(page.getByText('No app was installed or changed yet.')).toBeVisible()
        expect(await widthOf(page)).toBe(viewport.width)
    })
}

const NONE = { fetch: [], sql: false, listen: [] }

test('shows where an app is from, and its permissions', async ({ page }) => {
    const shop = {
        ...{ name: 'shop', version: '1.2.0', origin: 'operator', kind: 'js', state: null },
        source: { directory: '/srv/private-place' },
        grants: { asked: { ...NONE, sql: true }, granted: NONE },
    }
    await page.route(PACKAGES_ROUTE, route =>
        route.fulfill({ json: { packages: [shop], build: {}, server: { version: '1.0.0' } } })
    )
    await login(page)
    await openSettingsItem(page, 'Installed apps')
    await expect(apps(page)).toContainText('Installed here')
    await expect(apps(page)).toContainText('No special permission')
    await expect(apps(page)).toContainText(
        'Asks for, and does not have: direct use of the database'
    )
    await expect(page.getByText('private-place')).toHaveCount(0)
})

const at = Date.UTC(2026, 11, 14, 12)
const operation = (id: string, over: object) => ({
    ...{ id, kind: 'install', state: 'done', error: null, backup: null, step: null },
    ...{ startedAt: at, endedAt: at, actor: 'cli', plan: { changes: [] } },
    ...over,
})

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    test(`shows the history, page by page, at ${viewport.width} px`, async ({ page }) => {
        const failed = operation('2', {
            kind: 'upgrade',
            state: 'failed',
            error: { code: 'build_failed', message: 'of-the-server-7' },
            plan: { changes: [{ package: 'shop', from: '1.0.0', to: '2.0.0' }] },
        })
        await page.route(OPS_ROUTE, route => {
            const before = new URL(route.request().url()).searchParams.get('before')
            const json = before
                ? { ops: [operation('1', { actor: 'start' })], next: null }
                : { ops: [failed], next: '2' }
            return route.fulfill({ json })
        })
        await login(page)
        await openSettingsItem(page, 'Installed apps')
        await page.setViewportSize(viewport)
        await expect(operations(page)).toHaveCount(1)
        await expect(operations(page)).toContainText('Update')
        await expect(operations(page)).toContainText('Failed')
        await expect(operations(page)).toContainText('shop: 1.0.0 → 2.0.0')
        await expect(operations(page)).toContainText('The server could not build the apps.')
        await expect(page.getByText('of-the-server-7')).toHaveCount(0)

        await more(page).click()
        await expect(operations(page)).toHaveCount(2)
        await expect(operations(page).nth(1)).toContainText('At a start of the server')
        await expect(more(page)).toHaveCount(0)
        expect(await widthOf(page)).toBe(viewport.width)
    })
}

test('a history that did not load says so, and loads after another try', async ({ page }) => {
    let isRefused = true
    await page.route(OPS_ROUTE, route => {
        if (!isRefused) return route.continue()
        return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no' } } })
    })
    await login(page)
    await openSettingsItem(page, 'Installed apps')
    const failure = page.getByTestId('package-operations-failure')
    await expect(failure).toContainText('did not load')
    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('No app was installed or changed yet.')).toBeVisible()
})

test('a history that did not load again reads it again at another try', async ({ page }) => {
    let answer: 'first' | 'refused' | 'second' = 'first'
    await page.route(OPS_ROUTE, route => {
        if (answer === 'refused') {
            const error = { code: 'internal', message: 'no' }
            return route.fulfill({ status: 500, json: { error } })
        }
        const ops = [operation('1', {})]
        if (answer === 'second') ops.unshift(operation('2', { kind: 'uninstall' }))
        return route.fulfill({ json: { ops, next: null } })
    })
    await login(page)
    await openSettingsItem(page, 'Installed apps')
    await expect(operations(page)).toHaveCount(1)
    answer = 'refused'
    await openSettingsItem(page, 'Profile')
    await openSettingsItem(page, 'Installed apps')
    const failure = page.getByTestId('package-operations-failure')
    await expect(failure).toContainText('did not load')
    answer = 'second'
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(operations(page)).toHaveCount(2)
    await expect(failure).toHaveCount(0)
})

test('an admin has no link, and the page refuses', async ({ page, newMember }) => {
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password, { startAt: '/a/settings/installed-apps' })
    await expect(page.getByText('Only the owner can change this.')).toBeVisible()
    await expect(apps(page)).toHaveCount(0)
    await openSettings(page)
    await expect(page.getByTestId('settings-link-org-branding')).toBeVisible()
    await expect(page.getByTestId('settings-role-loading')).toHaveCount(0)
    await expect(page.getByTestId('settings-link-system-packages')).toHaveCount(0)
})
