import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openUserMenu, PHONE } from './helpers'

/** Each error of the page from its start: also one that an error boundary catches and draws for one moment only. */
function recordErrors(page: Page): string[] {
    const errors: string[] = []
    page.on('console', message => {
        if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', error => errors.push(String(error)))
    return errors
}

declare global {
    interface Window {
        __addresses?: string[]
    }
}

/** From now on, keeps each address that the app or the browser sets. */
function recordAddresses(page: Page) {
    return page.evaluate(() => {
        const addresses: string[] = []
        window.__addresses = addresses
        const add = () => addresses.push(location.pathname)
        for (const name of ['pushState', 'replaceState'] as const) {
            const change = history[name]
            history[name] = (...values) => {
                change.apply(history, values)
                add()
            }
        }
        // In the capture phase, so before the app reads the address
        window.addEventListener('popstate', add, true)
    })
}

const WAYS_BACK = {
    'the control of the page': (page: Page) => page.getByTestId('connect-back').click(),
    'the back button of the browser': (page: Page) => page.goBack(),
}

test('with no page before it, the control of a public page opens the sign-in', async ({ page }) => {
    // full load: the first load of a public page, with no page before it
    await page.goto('/a/connect')
    await page.getByTestId('connect-back').click()
    await expect(page.getByTestId('identifier')).toBeVisible()
})

// The page of the servers is public: it is outside the sign-in gate and has no records. A page that shows there for one
// moment without them throws.
for (const viewport of [PHONE, { width: 1280, height: 720 }]) {
    for (const [name, goBack] of Object.entries(WAYS_BACK)) {
        test(`at ${viewport.width} px, ${name} leads from a public page into the app with no error`, async ({
            page,
        }) => {
            const errors = recordErrors(page)
            // Only the More drawer has a link to the page of the servers
            await page.setViewportSize(PHONE)
            await login(page, {
                startAt: '/a/settings',
                landed: page.getByTestId('settings-index'),
            })
            await openUserMenu(page)
            await page.getByTestId('drawer-add-server').click()
            await expect(page.getByTestId('connect-back')).toBeVisible()
            await page.setViewportSize(viewport)
            await recordAddresses(page)

            await goBack(page)
            await expect(page.getByTestId('settings-index')).toBeVisible()
            await expect(page.getByTestId('connect-back')).toHaveCount(0)
            // `/a` is the landing page. It sends the user to the settings here, so only the addresses show a wrong "back"
            const addresses = await page.evaluate(() => window.__addresses ?? [])
            expect([...new Set(addresses)]).toEqual(['/a/settings'])
            expect(errors).toEqual([])
        })
    }
}
