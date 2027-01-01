import type { Request } from '@playwright/test'
import { expect, test } from './harness/test'
import { appShell, login, PHONE } from './helpers'

declare global {
    interface Window {
        __seen?: string[]
    }
}

/** Runs in the page before the app. It keeps each test id that the page shows, also for one moment. */
function recordEveryTestId() {
    const seen: string[] = []
    window.__seen = seen
    const record = () => {
        for (const element of document.querySelectorAll('[data-testid]')) {
            const id = element.getAttribute('data-testid')
            if (id !== null && !seen.includes(id)) seen.push(id)
        }
    }
    new MutationObserver(record).observe(document, { subtree: true, childList: true })
}

for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    // full load: the subject of each test is an address that a person opens from outside the app
    test.describe(`at ${viewport.width} px`, () => {
        test.use({ viewport })

        test('a cold deep link keeps its path and shows no sign-in form', async ({ page }) => {
            await login(page)
            await page.addInitScript(recordEveryTestId)
            await page.goto('/a/settings?tab=profile#top')
            await expect(appShell(page)).toBeVisible()
            const { pathname, search } = new URL(page.url())
            expect(pathname + search).toBe('/a/settings?tab=profile')
            const seen = await page.evaluate(() => window.__seen)
            // Without the first check, a recorder that records nothing would pass
            expect(seen).toContain('app-frame')
            expect(seen).not.toContain('identifier')
        })

        test('an unknown path shows Not found inside the shell', async ({ page }) => {
            await login(page)
            await page.goto('/a/no-such-page')
            await expect(page.getByText('Not found')).toBeVisible()
            await expect(appShell(page)).toBeVisible()
        })

        test('a public path opens with no session', async ({ page }) => {
            await page.goto('/a/accept-invite#token=wrong')
            await expect(page.getByText('This link is no longer valid')).toBeVisible()
            await expect(page.getByTestId('identifier')).toHaveCount(0)
        })

        test('the page of a package is below /a, inside the frame', async ({ page }) => {
            await login(page)
            await page.goto('/a/shortcutstub')
            await expect(page.getByTestId('shortcutstub-landing')).toBeVisible()
            await expect(appShell(page)).toBeVisible()
        })

        test('the page of a package asks a visitor with no session to sign in', async ({
            page,
        }) => {
            await page.goto('/a/shortcutstub')
            await expect(page.getByTestId('identifier')).toBeVisible()
            await expect(page.getByTestId('shortcutstub-landing')).toHaveCount(0)
        })

        for (const who of ['nobody', 'a signed-in user']) {
            test(`a public page of a package opens for ${who} with no frame and no user`, async ({
                page,
            }) => {
                if (who !== 'nobody') await login(page)
                // A tab of its own, with the session of the browser: the app in the first tab still sends requests
                const tab = await page.context().newPage()
                const asked: Request[] = []
                tab.on('request', request => asked.push(request))
                await tab.goto('/p/shortcutstub/open')
                await expect(tab.getByTestId('shortcutstub-open')).toBeVisible()
                await expect(appShell(tab)).toHaveCount(0)
                await expect(tab.getByTestId('identifier')).toHaveCount(0)
                expect(new URL(tab.url()).pathname).toBe('/p/shortcutstub/open')
                const asUser = asked.filter(request => request.headers().authorization)
                expect(asUser.map(request => request.url())).toEqual([])
                // The tab has the session that the case is about
                if (who !== 'nobody') {
                    await tab.goto('/a/shortcutstub')
                    await expect(appShell(tab)).toBeVisible()
                }
            })
        }
    })
}
