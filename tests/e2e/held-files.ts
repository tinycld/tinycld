import type { Page, Route } from '@playwright/test'

/** Waits until the page used the file: a press that waits for it had the time to move the user. */
async function useFile(page: Page, address: string) {
    await page.evaluate(async file => {
        // The same module as the one of the press, so it ends together with it. A file that is gone gives an error.
        await import(file).catch(() => {})
        for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame)
        // React draws in tasks, and the browser is idle only after them
        await new Promise(done => requestIdleCallback(done))
    }, address)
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
