import type { BrowserContext } from '@playwright/test'

/**
 * Gives the idle callbacks of a page some time after `clock.install()`, as a browser does. A page that loaded before the
 * install does not get it.
 *
 * The clock of Playwright calls them with no time left. TanStack DB then moves the cleanup of a collection to the next
 * idle time, without an end: one callback for each collection that nobody uses, in each 50 ms of the clock. The clock
 * waits for a real timer after each callback. With 15 of them `runFor(10_000)` took 16 s, and with 115 of them each
 * `fastForward` took 0.5 s.
 */
export function giveIdleTime(context: BrowserContext): void {
    const { clock } = context
    const install = clock.install.bind(clock)
    clock.install = async options => {
        await install(options)
        // After the script of the clock, which replaces `requestIdleCallback` in each document
        await context.addInitScript(() => {
            const request = window.requestIdleCallback
            window.requestIdleCallback = (callback, options) =>
                request(() => callback({ didTimeout: false, timeRemaining: () => 50 }), options)
        })
    }
}
