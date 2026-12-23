import { expect, type Page } from '@playwright/test'

/**
 * Holds each write of the page until `refuse` answers it, for a refusal that no user can cause from the screen. Call it
 * before the page loads the app.
 */
export async function holdWrites(page: Page) {
    const held: ((code: string) => void)[] = []
    let isHolding = false
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const { t, id } = JSON.parse(String(message))
            if (!isHolding || t !== 'write') {
                server.send(message)
                return
            }
            held.push(code =>
                socket.send(JSON.stringify({ t: 'error', id, code, message: 'text of the server' }))
            )
        })
    })
    return {
        start: () => {
            isHolding = true
        },
        async refuse(code: string) {
            await expect.poll(() => held.length).toBe(1)
            held.pop()?.(code)
        },
    }
}
