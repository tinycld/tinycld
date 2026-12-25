// Holds a file of a page, so that a spec can act while the page is on its way.
import type { Page, Route } from '@playwright/test'

export const HELP_FILE = /route-a-help-(?!package|layout)/

/** Waits until the page did the work that it has now, with the frames and the drawing of React. */
export async function untilIdle(page: Page) {
    await page.evaluate(async () => {
        for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame)
        // React draws in tasks, and the browser is idle only after them
        await new Promise(done => requestIdleCallback(done))
    })
}

/** Waits until the page used the file: a press that waits for it had the time to move the user. */
async function useFile(page: Page, address: string) {
    // The same module as the one of the press, so it ends together with it. A file that is gone gives an error.
    await page.evaluate(file => import(file).then(() => {}).catch(() => {}), address)
    await untilIdle(page)
}

/**
 * Holds the first request for `file`. `answer` ends it. `release` also waits until the page used it, so the page must not
 * load another document.
 */
export async function holdFile(page: Page, file: RegExp, end = (route: Route) => route.continue()) {
    const arrived = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    // Not with `times`: the end of the last such route lets go of each request that another one holds
    let isFirst = true
    await page.route(file, async route => {
        if (!isFirst) return route.continue()
        isFirst = false
        arrived.resolve()
        await released.promise
        await end(route)
    })
    const answer = async () => {
        await arrived.promise
        const response = page.waitForResponse(file)
        released.resolve()
        return (await response).url()
    }
    const release = async () => useFile(page, await answer())
    return { arrived: arrived.promise, isAsked: () => !isFirst, answer, release }
}
