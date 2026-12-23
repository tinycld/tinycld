import type { Page } from '@playwright/test'

/** Everything that a script of the page can read of what the browser keeps. */
export const readableStores = (page: Page) =>
    page.evaluate(() => ({
        cookie: document.cookie,
        local: Object.entries(localStorage),
        session: Object.entries(sessionStorage),
    }))

/** The lines of the console and the addresses of the requests, from now on. A log server or a proxy can keep both. */
export function recordPage(page: Page): string[] {
    const lines: string[] = []
    page.on('console', message => lines.push(message.text()))
    page.on('request', request => lines.push(request.url()))
    return lines
}
