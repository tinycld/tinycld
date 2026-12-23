import { expect, type Page } from '@playwright/test'

/** What the server says about a write that it refuses. A code alone gets a text for a developer. */
interface Refusal {
    code: string
    message?: string
    /** The field at fault. */
    field?: string
    /** The code of the hook that refused, for the code `rejected`. */
    reason?: string
}

/**
 * Holds each write of the page until `refuse` answers it, for a refusal that no user can cause from the screen. Call it
 * before the page loads the app.
 */
export async function holdWrites(page: Page) {
    const held: ((error: Refusal) => void)[] = []
    let isHolding = false
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const { t, id } = JSON.parse(String(message))
            if (!isHolding || t !== 'write') {
                server.send(message)
                return
            }
            held.push(refusal => {
                const error = { message: 'text of the server', ...refusal }
                socket.send(JSON.stringify({ t: 'writeResult', id, ok: false, error }))
            })
        })
    })
    return {
        start: () => {
            isHolding = true
        },
        async refuse(refusal: string | Refusal) {
            await expect.poll(() => held.length).toBe(1)
            held.pop()?.(typeof refusal === 'string' ? { code: refusal } : refusal)
        },
    }
}
