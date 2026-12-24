import { chromium, expect, test } from '@playwright/test'
import { buildAndPublish, fillAndSend } from './web-forms-helpers'

/**
 * The public page inside an iframe on another origin. The cases with no frame are in `tests/e2e/web-forms*.spec.ts`.
 */

/**
 * Frames the form on a page served from hostOrigin (synthesized with
 * page.route, so the frame is really cross-origin) in its own browser with
 * Private Network Access checks off: otherwise Chrome blocks public→localhost
 * before our frame-ancestors header is ever consulted, and the refusal case
 * would pass for the wrong reason.
 */
async function frameFormAt(hostOrigin: string, formUrl: string) {
    const browser = await chromium.launch({
        args: ['--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessChecks'],
    })
    const page = await browser.newPage()
    let failure: string | null = null
    page.on('requestfailed', r => {
        if (r.url().startsWith(formUrl)) failure = r.failure()?.errorText ?? 'unknown'
    })
    const origin = new URL(formUrl).origin
    await page.route(`${hostOrigin}/**`, route =>
        route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: `<!doctype html><title>Host</title>
                <iframe id="f" src="${formUrl}" data-tinycld-form style="width:100%;border:0"></iframe>
                <script src="${origin}/forms-embed.js"></script>
                <script>document.getElementById('f').addEventListener('tinycld:form-submitted', e => { document.title = 'submitted:' + e.detail.form })</script>`,
        })
    )
    await page.goto(`${hostOrigin}/host.html`)
    return { page, browser, frame: page.frameLocator('#f'), failure: () => failure }
}

// One framing browser for each test: closing a manually launched browser
// flushes its recorded trace, which costs seconds, so each test pays it once.
test('an allowed site frames the form, sizes it and hears the submission', async ({ page }) => {
    const url = await buildAndPublish(page, `Embed ${Date.now()}`, {
        domains: 'https://client.example',
    })
    const allowed = await frameFormAt('https://client.example', url)
    try {
        // The frame grows to show the whole form: Send sits inside it.
        const frameEl = allowed.page.locator('#f')
        const send = allowed.frame.getByTestId('form-wizard-next')
        await expect(send).toBeVisible()
        await expect
            .poll(async () => {
                const frameBox = await frameEl.boundingBox()
                const sendBox = await send.boundingBox()
                if (!frameBox || !sendBox) return false
                return sendBox.y + sendBox.height <= frameBox.y + frameBox.height
            })
            .toBe(true)
        const before = (await frameEl.boundingBox())?.height ?? 0

        await fillAndSend(allowed.frame, allowed.page, 'Embedded Visitor')
        await expect(allowed.frame.getByTestId('web-form-confirmation')).toBeVisible()
        await expect(allowed.page).toHaveTitle(/^submitted:/)
        // And shrinks to the confirmation after sending.
        await expect
            .poll(async () => (await frameEl.boundingBox())?.height ?? 0)
            .toBeLessThan(before)
    } finally {
        await allowed.browser.close()
    }
})

test('a site not on the list cannot frame the form', async ({ page }) => {
    const url = await buildAndPublish(page, `Blocked ${Date.now()}`, {
        domains: 'https://client.example',
    })
    const blocked = await frameFormAt('https://evil.example', url)
    try {
        await expect.poll(blocked.failure).toContain('ERR_BLOCKED_BY_RESPONSE')
    } finally {
        await blocked.browser.close()
    }
})
