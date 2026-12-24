// A fragment of HTML with the text of other users: how the app shows it, what a hostile one cannot do, and the print. The
// page of this spec is `RenderedHtmlPage.tsx`. See the README.
import type { Page } from '@playwright/test'
import { expect, test } from '../../e2e/harness/test'
import { login } from '../../e2e/helpers'

const PAGE = '/a/rendered-html'
const OUTSIDE = 'https://outside.test'
const PIXEL =
    'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/%3E'

const documentOf = (page: Page) => page.frameLocator('iframe[title="Document"]')
const frameOf = (page: Page) => page.locator('iframe[title="Document"]')

async function openPage(page: Page) {
    /** The requests that left the page for the other server, or for a file that only the fragment names. */
    const asked: string[] = []
    await page.context().route(/outside\.test|hostile/, route => {
        asked.push(route.request().url())
        return route.fulfill({
            contentType: 'text/javascript',
            body: 'window.isHostile = true',
        })
    })
    await login(page, { startAt: PAGE, landed: page.getByRole('button', { name: 'Print' }) })
    return asked
}

async function show(page: Page, html: string, css = '') {
    await page.getByLabel('CSS', { exact: true }).fill(css)
    await page.getByLabel('HTML', { exact: true }).fill(html)
}

test('the frame has the height of the document, which can also become shorter', async ({
    page,
}) => {
    await openPage(page)
    const cells = '<td>a wide cell</td>'.repeat(200)
    const table = `<table><tr>${cells}</tr></table>`
    await show(page, `<div class="tall">Tall</div>${table}`, '.tall { height: 3000px }')
    await expect(frameOf(page)).toHaveCSS('height', /^30\d\dpx$/)
    // A wide table scrolls in its own place
    const isWide = () => document.documentElement.scrollWidth > window.innerWidth
    expect(await documentOf(page).locator('html').evaluate(isWide)).toBe(false)
    await show(page, '<div class="short">Short</div>', '.short { height: 200px }')
    await expect(frameOf(page)).toHaveCSS('height', '200px')
})

test('a link opens in a new tab, and one to a place in the document scrolls to it', async ({
    page,
}) => {
    await openPage(page)
    await show(
        page,
        `<a href="#end">Down</a><a href="${OUTSIDE}/a?b=1"><b>Out</b></a>
        <a href="javascript:window.isHostile = true">Script</a><a href="otherapp://pay">App</a>
        <p style="height: 3000px">Text</p><h2 id="end">End</h2>`
    )
    const opened: Page[] = []
    page.context().on('page', tab => opened.push(tab))
    const inside = documentOf(page)
    await inside.getByText('Script').click()
    await inside.getByText('App', { exact: true }).click()
    await inside.getByText('Down').click()
    await expect(inside.getByText('End')).toBeInViewport()

    const tab = page.waitForEvent('popup')
    await inside.getByText('Out').click()
    await expect(await tab).toHaveURL(`${OUTSIDE}/a?b=1`)
    expect(await (await tab).evaluate(() => window.opener)).toBeNull()
    expect(opened).toHaveLength(1)
    expect(page.url()).toContain(PAGE)
    await expect(inside.getByText('Text')).toBeAttached()
})

const HOSTILE: { name: string; html?: string; css?: string; press?: string }[] = [
    { name: 'a script', html: '<script>window.isHostile = true</script>' },
    { name: 'a script file of our server', html: '<script src="/hostile.js"></script>' },
    { name: 'a script file of another server', html: `<script src="${OUTSIDE}/a.js"></script>` },
    { name: 'an event handler', html: '<img src="data:," onerror="window.isHostile = true">' },
    {
        name: 'an event handler of a button',
        html: '<button onclick="window.isHostile = true">Press</button>',
        press: 'Press',
    },
    { name: 'a base', html: `<base href="${OUTSIDE}/"><img src="a.png">` },
    { name: 'a refresh', html: `<meta http-equiv="refresh" content="0;url=${OUTSIDE}/">` },
    { name: 'a refresh to our server', html: '<META/http-equiv=refresh content="0;url=/hostile">' },
    {
        name: 'a form',
        html: '<form action="/hostile" method="post"><button>Send</button></form>',
        press: 'Send',
    },
    { name: 'a frame', html: `<iframe src="/hostile"></iframe><iframe src="${OUTSIDE}"></iframe>` },
    { name: 'a style file', html: `<link rel="stylesheet" href="${OUTSIDE}/a.css">` },
    {
        name: 'CSS that ends its element',
        css: `</style><script>window.isHostile = true</script><img src="${OUTSIDE}/a.png">`,
    },
    {
        name: 'CSS that loads',
        css: `@import url("${OUTSIDE}/a.css"); body { background: url("${OUTSIDE}/a.png") }`,
    },
    { name: 'an open comment', html: '<!--' },
]
test('a hostile fragment runs no script, asks no other server and stays in its place', async ({
    page,
}) => {
    const asked = await openPage(page)
    const opened: string[] = []
    page.context().on('page', () => opened.push('a new tab'))
    page.on('framenavigated', frame => {
        // The browser shows its own error page in a frame of the fragment that the policy blocks
        const isBlocked =
            frame.url().startsWith('chrome-error:') && frame.parentFrame()?.url() === 'about:srcdoc'
        if (frame.url() !== 'about:srcdoc' && !isBlocked) opened.push(frame.url())
    })
    for (const { name, html = '', css, press } of HOSTILE) {
        await test.step(name, async () => {
            await show(page, `<p style="height: 333px">Before ${name}</p>${html}`, css)
            const text = documentOf(page).getByText(`Before ${name}`, { exact: true })
            await expect(text).toBeVisible()
            if (press) await documentOf(page).getByRole('button', { name: press }).click()
            // A refresh starts after the load
            const isHostile = await text.evaluate(
                () => new Promise(resolve => setTimeout(() => resolve('isHostile' in window), 250))
            )
            expect(isHostile).toBe(false)
            expect({ asked, opened }).toEqual({ asked: [], opened: [] })
            // The script of core still works
            await expect(frameOf(page)).toHaveCSS('height', /^3[3-9]\dpx$|^[45]\d\dpx$/)
        })
    }
})

test('the fragment cannot reach the app', async ({ page }) => {
    await openPage(page)
    await show(page, '<p>Text</p>')
    const reached = await documentOf(page)
        .getByText('Text')
        .evaluate(() => {
            const tries = [() => window.parent.document, () => document.cookie, () => localStorage]
            return tries.map(attempt => {
                try {
                    attempt()
                    return true
                } catch {
                    return false
                }
            })
        })
    expect(reached).toEqual([false, false, false])
})

test('images of our server come, and the app tells of the ones of other servers', async ({
    page,
}) => {
    const asked = await openPage(page)
    const sentence = page.getByText('Images from other sites are not shown.')
    await page.context().route('**/own.svg', route =>
        route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>',
        })
    )
    const widthOf = (name: string) =>
        documentOf(page)
            .getByAltText(name)
            .evaluate(image => (image as HTMLImageElement).naturalWidth)
    await show(page, `<img alt="own" src="/own.svg"><img alt="inside" src='${PIXEL}'>`)
    await expect.poll(() => widthOf('own')).toBe(40)
    await expect.poll(() => widthOf('inside')).toBe(10)
    await expect(sentence).toBeHidden()

    await show(page, `<img alt="out" src="${OUTSIDE}/a.png">`)
    await expect(sentence).toBeVisible()
    expect(asked).toEqual([])
    await show(page, '<p>Text</p>')
    await expect(sentence).toBeHidden()
})

test('the print has the full document with its name, and no script, and leaves nothing', async ({
    page,
}) => {
    // It sees the frame from the app, because no script runs in the frame
    await page.addInitScript(() => {
        const prints: object[] = []
        Object.assign(window, { prints })
        const watch = (frame: HTMLIFrameElement) =>
            frame.addEventListener('load', () => {
                const view = frame.contentWindow
                view?.addEventListener('beforeprint', () => {
                    const { title, documentElement, images, body } = view.document
                    prints.push({
                        sandbox: frame.getAttribute('sandbox'),
                        titles: [title, document.title],
                        lang: documentElement.lang === document.documentElement.lang,
                        widths: [...images].map(({ naturalWidth }) => naturalWidth),
                        color: getComputedStyle(body).color,
                        isHostile: 'isHostile' in view,
                    })
                })
            })
        new MutationObserver(changes => {
            for (const node of changes.flatMap(({ addedNodes }) => [...addedNodes])) {
                if (node instanceof HTMLIFrameElement && node.sandbox.contains('allow-modals')) {
                    watch(node)
                }
            }
        }).observe(document, { childList: true, subtree: true })
    })
    const asked = await openPage(page)
    const warnings: string[] = []
    page.on('console', message => {
        if (message.text().includes('did not load in time')) warnings.push(message.text())
    })
    await show(
        page,
        `<img src='${PIXEL}' loading="lazy"><script>window.isHostile = true</script>
        <img src="${OUTSIDE}/a.png" onerror="window.isHostile = true">
        <script src="/hostile.js"></script>`,
        'body { color: rgb(1, 2, 3) }'
    )
    const title = await page.title()
    const button = page.getByRole('button', { name: 'Print' })
    const prints = () => page.evaluate(() => Reflect.get(window, 'prints'))
    const print = {
        sandbox: 'allow-same-origin allow-modals',
        titles: ['Report <1>', 'Report <1>'],
        lang: true,
        widths: [10, 0],
        color: 'rgb(1, 2, 3)',
        isHostile: false,
    }
    await button.click()
    await expect(page.getByTestId('print-status')).toHaveText('success')
    expect(await prints()).toEqual([print])
    await expect(page.locator('iframe')).toHaveCount(1)
    await expect(page).toHaveTitle(title)
    await expect(button).toBeFocused()

    await button.click()
    await expect.poll(prints).toEqual([print, print])
    await expect(page.locator('iframe')).toHaveCount(1)
    expect({ asked, warnings }).toEqual({ asked: [], warnings: [] })
})
