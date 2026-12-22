import type { Page, WebSocketRoute } from '@playwright/test'
import { expect, test } from './harness/test'
import { login } from './helpers'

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
        await login(page, {
            startAt: '/a/settings',
            landed: page.getByTestId('settings-index'),
        })
        await down.start()

        const notice = page.getByRole('button', {
            name: "Can't reach the server. Tap for options",
        })
        await expect(notice).toBeVisible({ timeout: 10_000 })
        await notice.click()
        const options = page.getByTestId('connection-options')
        await page.getByTestId('connection-options-retry').click()
        await expect(options).toContainText("Still can't reach the server.")

        await down.stop()
        await page.getByTestId('connection-options-retry').click()
        await expect(options).toBeHidden()
        await expect(page.getByTestId('connection-indicator')).toBeHidden({ timeout: 10_000 })
    })
})

/** Takes the server away from the page and gives it back: its open connection, new ones, and the health check. */
async function serverSwitch(page: Page) {
    const sockets = new Set<WebSocketRoute>()
    let isDown = false
    await page.routeWebSocket('**/ws', socket => {
        if (isDown) {
            void socket.close()
            return
        }
        socket.connectToServer()
        sockets.add(socket)
    })
    await page.route('**/api/core/public-config', route =>
        isDown ? route.abort() : route.continue()
    )
    return {
        async start() {
            isDown = true
            await Promise.all([...sockets].map(socket => socket.close()))
            sockets.clear()
        },
        async stop() {
            isDown = false
        },
    }
}
