import { expect, type Page } from '@playwright/test'

/**
 * Holds each write of the page until `refuse` answers it, for a refusal that no user can cause from the screen. Call it
 * before the page loads the app.
 */
export async function holdWrites(page: Page) {
    const held: ((code: string, field?: string) => void)[] = []
    let isHolding = false
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const { t, id } = JSON.parse(String(message))
            if (!isHolding || t !== 'write') {
                server.send(message)
                return
            }
            held.push((code, field) => {
                // As the server refuses a write. An `error` frame has no field.
                const error = { code, field, message: 'text of the server' }
                socket.send(JSON.stringify({ t: 'writeResult', id, ok: false, error }))
            })
        })
    })
    const arrived = () => expect.poll(() => held.length).toBe(1)
    return {
        start: () => {
            isHolding = true
        },
        /** The next writes go to the server again. */
        stop: () => {
            isHolding = false
        },
        /** Waits until the page sent a write. */
        arrived,
        /** `field` is the field at fault, when the refusal names one. */
        async refuse(code: string, field?: string) {
            await arrived()
            held.pop()?.(code, field)
        },
    }
}
