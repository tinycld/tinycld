import type { Page } from '@playwright/test'

/** The server does the work of each request to `path` (the end of the address), and the page gets no answer. */
export const loseAnswerOf = (page: Page, path: string) =>
    page.route(`**${path}`, async route => {
        await route.fetch()
        await route.abort()
    })

type Frame = Record<string, unknown>

interface Changes {
    /** Gives the code of the refusal for a request of the page, or undefined for a request that goes to the server. */
    refuse: (request: Frame) => string | undefined
    /** Gives the answer that the page gets in place of the one of the server. */
    change?: (answer: Frame) => Frame
}

/**
 * Changes answers of the server, for a limit that needs thousands of rows. Call it before the page loads the app, or
 * load the page again after it.
 */
export async function changeAnswers(page: Page, { refuse, change = answer => answer }: Changes) {
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const request: Frame = JSON.parse(String(message))
            const code = refuse(request)
            if (code === undefined) server.send(message)
            else {
                const refusal = { t: 'error', id: request.id, code, message: 'text of the server' }
                socket.send(JSON.stringify(refusal))
            }
        })
        server.onMessage(message => {
            socket.send(JSON.stringify(change(JSON.parse(String(message)))))
        })
    })
}
