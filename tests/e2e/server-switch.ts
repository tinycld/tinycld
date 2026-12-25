import type { Page, WebSocketRoute } from '@playwright/test'

/** Takes the server away from the page and gives it back: its open connection, new ones, and each request. */
export async function serverSwitch(page: Page) {
    const sockets = new Set<WebSocketRoute>()
    let isDown = false
    let onFrame: (frame: string) => void = () => {}
    const start = async () => {
        isDown = true
        await Promise.all([...sockets].map(socket => socket.close()))
        sockets.clear()
    }
    await page.routeWebSocket('**/ws', socket => {
        if (isDown) {
            void socket.close()
            return
        }
        const server = socket.connectToServer()
        socket.onMessage(message => {
            onFrame(String(message))
            // The frame that took the server away does not get to it
            if (!isDown) server.send(message)
        })
        sockets.add(socket)
    })
    await page.route('**/*', route => (isDown ? route.abort() : route.continue()))
    return {
        start,
        /** As `start`, at the first frame of the page that `isLast` takes. Call it before the page loads the app. */
        startAtFrame(isLast: (frame: { t: string; collection?: string }) => boolean) {
            return new Promise<void>(resolve => {
                onFrame = message => {
                    if (!isLast(JSON.parse(message))) return
                    onFrame = () => {}
                    void start().then(resolve)
                }
            })
        },
        async stop() {
            isDown = false
        },
    }
}
