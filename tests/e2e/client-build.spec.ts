import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login } from './helpers'

interface Hello {
    t: string
    build?: string | null
    platform?: string | null
}

/** The first message of each connection that the page opens. */
function helloesOf(page: Page): Hello[] {
    const helloes: Hello[] = []
    page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => {
            const message: Hello = JSON.parse(String(payload))
            if (message.t === 'hello') helloes.push(message)
        })
    )
    return helloes
}

// `serve` closes the connection of a page with another build, and the page then loads the new one. A test server does
// not compare the builds, so this covers only what the page sends.
test('the page tells the server which build it runs', async ({ page, request }) => {
    const html = await (await request.get('/')).text()
    const [, build] = /<meta name="ferrobase-build" content="([^"]+)">/.exec(html) ?? []
    expect(build).toBeDefined()

    const helloes = helloesOf(page)
    await login(page)
    await expect.poll(() => helloes).toHaveLength(1)
    expect(helloes[0]).toMatchObject({ build, platform: 'web' })
})
