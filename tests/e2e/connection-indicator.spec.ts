import { expect, test } from './harness/test'
import { login } from './helpers'
import { serverSwitch } from './server-switch'

test.describe('Connection notice', () => {
    test('says offline when the browser goes offline and stops on recovery', async ({
        page,
        context,
    }) => {
        // The page must be complete before the network goes: a part of the app that still loads would fail
        await login(page, {
            startAt: '/a/settings',
            landed: page.getByTestId('settings-index'),
        })

        const offlineNotice = page.getByText('Offline — waiting for a connection', { exact: true })
        await expect(page.getByTestId('connection-indicator')).toBeHidden()

        await context.setOffline(true)
        await expect(offlineNotice).toBeVisible({ timeout: 3_000 })

        // Live updates may still be reconnecting once the network is back, so
        // only the offline wording must go at once.
        await context.setOffline(false)
        await expect(offlineNotice).toBeHidden({ timeout: 2_000 })
    })

    // A write of the user would wait 60 seconds for this server, with no word on the screen
    test('tells that the server is down, and gives options until it is back', async ({ page }) => {
        const down = await serverSwitch(page)
        // The app waits longer between its tries at each failure, and the test does not
        await page.clock.install()
        await login(page, {
            startAt: '/a/settings',
            landed: page.getByTestId('settings-index'),
        })
        await down.start()

        const notice = page.getByRole('button', {
            name: "Can't reach the server. Tap for options",
        })
        // Each step puts the clock past the next try of the app, at most 30 s
        await expect(async () => {
            await page.clock.fastForward(30_000)
            await expect(notice).toBeVisible({ timeout: 500 })
        }).toPass()
        await notice.click()
        const options = page.getByTestId('connection-options')
        await page.getByTestId('connection-options-retry').click()
        await expect(options).toContainText("Still can't reach the server.")

        await down.stop()
        await page.getByTestId('connection-options-retry').click()
        await expect(options).toBeHidden()
        await expect(async () => {
            await page.clock.fastForward(30_000)
            await expect(page.getByTestId('connection-indicator')).toBeHidden({ timeout: 500 })
        }).toPass()
    })
})
