import type { Page, WebSocketRoute } from '@playwright/test'

/** Takes the server away from the page and gives it back: its open connection, new ones, and each request. */
export async function serverSwitch(page: Page) {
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
    await page.route('**/*', route => (isDown ? route.abort() : route.continue()))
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
