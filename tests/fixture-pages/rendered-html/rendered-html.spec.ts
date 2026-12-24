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
    await show(page, '')
    await expect(frameOf(page)).toHaveCSS('height', '0px')
})

test('the frame shows a part that has its own place', async ({ page }) => {
    await openPage(page)
    const css = '.low { position: absolute; top: 700px; left: 0; height: 100px }'
    await show(page, '<p>Text</p><div class="low">Low</div>', css)
    await expect(frameOf(page)).toHaveCSS('height', '800px')
    // Not in a second place that scrolls
    const surface = documentOf(page).locator('#surface')
    expect(await surface.evaluate(node => node.scrollHeight - node.clientHeight)).toBe(0)
    await show(page, '<div class="short">Short</div>', '.short { height: 200px }')
    await expect(frameOf(page)).toHaveCSS('height', '200px')
})

const LOOPS = [
    { name: 'grows a little', css: '.loop { height: calc(100vh + 1px) }' },
    { name: 'doubles', css: '.loop { height: 200vh }' },
    {
        name: 'changes between two heights',
        css: '.loop { height: 700px } @media (min-height: 500px) { .loop { height: 300px } }',
    },
]

test('the frame shows all of a document whose images come one after the other', async ({
    page,
}) => {
    await openPage(page)
    let answered = 0
    await page.context().route('**/slow-*.svg', async route => {
        await new Promise(resolve => setTimeout(resolve, 150 * ++answered))
        await route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="100"/>',
        })
    })
    const images = Array.from(
        { length: 6 },
        (_, index) => `<img src="/slow-${index}.svg" loading="lazy" style="display: block">`
    )
    await show(page, images.join(''))
    await expect(frameOf(page)).toHaveCSS('height', '600px')
})

test('the frame shows all of a document that grew many times before an image was complete', async ({
    page,
}) => {
    await openPage(page)
    const image = Promise.withResolvers<void>()
    await page.context().route('**/last.svg', async route => {
        await image.promise
        await route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="100"/>',
        })
    })
    // The image has its height from the start, so only its `load` event tells that it is complete. The `load` of the page
    // does not wait for a lazy image.
    const css = 'img { display: block; height: 100px } .part { height: 100px }'
    await show(page, '<img src="/last.svg" loading="lazy"><div class="part">Part</div>', css)
    await expect(frameOf(page)).toHaveCSS('height', '200px')
    // As images of a slow network, which get their height with their first bytes. A route cannot send a part of an answer.
    await documentOf(page)
        .getByText('Part')
        .evaluate(async part => {
            for (let step = 2; step <= 8; step++) {
                part.style.height = `${step * 100}px`
                await new Promise(resolve => setTimeout(resolve, 100))
            }
        })
    await expect(frameOf(page)).not.toHaveCSS('height', '900px')
    image.resolve()
    await expect(frameOf(page)).toHaveCSS('height', '900px')
})

test('the frame shows all of a part that opens in steps', async ({ page }) => {
    await openPage(page)
    const css = `.part { height: 100px; transition: height 0.5s linear }
        input { display: block; margin: 0; height: 20px } :checked + .part { height: 900px }`
    await show(page, '<input type="checkbox"><div class="part">Part</div>', css)
    await expect(frameOf(page)).toHaveCSS('height', '120px')
    await documentOf(page).getByRole('checkbox').check()
    await expect(frameOf(page)).toHaveCSS('height', '920px')
    await documentOf(page).getByRole('checkbox').uncheck()
    await expect(frameOf(page)).toHaveCSS('height', '120px')
})

test('the frame follows a document that has another height in each theme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await openPage(page)
    const css = `:root { color-scheme: light dark } .part { height: 200px }
        @media (prefers-color-scheme: dark) { .part { height: 500px } }`
    await show(page, '<div class="part">Part</div>', css)
    await expect(frameOf(page)).toHaveCSS('height', '200px')
    for (let change = 0; change < 3; change++) {
        await page.emulateMedia({ colorScheme: 'dark' })
        await expect(frameOf(page)).toHaveCSS('height', '500px')
        await page.emulateMedia({ colorScheme: 'light' })
        await expect(frameOf(page)).toHaveCSS('height', '200px')
    }
})

test('the frame becomes shorter when a part with its own place closes', async ({ page }) => {
    await openPage(page)
    const css = '.low { position: absolute; top: 900px; height: 100px } details { height: 50px }'
    await show(
        page,
        '<details open><summary>More</summary><div class="low">Low</div></details>',
        css
    )
    await expect(frameOf(page)).toHaveCSS('height', '1000px')
    await documentOf(page).getByText('More').click()
    await expect(frameOf(page)).toHaveCSS('height', '50px')
})

test('a transition that starts again with each height has an end', async ({ page }) => {
    await openPage(page)
    const css = '.loop { height: calc(100vh + 1px); transition: height 0.02s }'
    await show(page, '<div class="loop">Loop</div>', css)
    await expect(documentOf(page).getByText('Loop')).toBeVisible()
    const isAtRest = async () => {
        const before = await frameOf(page).evaluate(frame => frame.clientHeight)
        await page.waitForTimeout(1000)
        return (await frameOf(page).evaluate(frame => frame.clientHeight)) === before
    }
    await expect.poll(isAtRest, { timeout: 15_000 }).toBe(true)
    expect(await frameOf(page).evaluate(frame => frame.clientHeight)).toBeLessThan(200)
})

for (const { name, css } of LOOPS) {
    test(`the frame stops when a document that follows its height ${name}`, async ({ page }) => {
        await openPage(page)
        await show(page, '<div class="loop">Loop</div>', css)
        await expect(documentOf(page).getByText('Loop')).toBeVisible()
        const heights = await frameOf(page).evaluate(async frame => {
            const seen: number[] = []
            const observer = new MutationObserver(() => seen.push(frame.clientHeight))
            observer.observe(frame, { attributes: true, attributeFilter: ['style'] })
            // Until the frame is at rest
            let count = -1
            while (count < seen.length) {
                count = seen.length
                await new Promise(resolve => setTimeout(resolve, 1000))
                if (seen.length > 50) break
            }
            observer.disconnect()
            return [...seen, frame.clientHeight]
        })
        expect(heights.length).toBeLessThan(10)
        expect(heights.at(-1)).toBeLessThan(10_000)
        // A new document starts again
        await show(page, '<div class="short">Short</div>', '.short { height: 200px }')
        await expect(frameOf(page)).toHaveCSS('height', '200px')
    })
}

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

test('no press follows a link of MathML, and a part in a name still reacts', async ({ page }) => {
    await openPage(page)
    await show(
        page,
        `<math><mtext href="/hostile">Formula</mtext></math>
        <a name="part"><details><summary>More</summary>Inside</details><input type="checkbox"></a>`
    )
    const inside = documentOf(page)
    // Chromium follows no address of MathML and other browsers do, so this sees only that the press has no action
    const html = inside.locator('html')
    await html.evaluate(root => {
        const note = (event: Event) => {
            root.dataset.prevented = String(event.defaultPrevented)
        }
        root.addEventListener('click', note, { once: true })
    })
    await inside.getByText('Formula').click()
    await expect(html).toHaveAttribute('data-prevented', 'true')
    await inside.getByText('More').click()
    await expect(inside.getByText('Inside')).toBeVisible()
    await inside.getByRole('checkbox').check()
    await expect(inside.getByRole('checkbox')).toBeChecked()
})

// A link that the script of core cannot see, or whose address it cannot read
const RECT = '<rect width="200" height="30" />'
// With no closed tree it is a link as each other one, so it has an address that the app does not open
const HIDDEN_LINK = '<a href="about:blank#hostile" target="_self" style="display: block">Link</a>'

/** The step presses the element with `data-press`, by its place: a selector does not see into a closed tree. */
const HOSTILE: { name: string; html?: string; css?: string }[] = [
    { name: 'a script', html: '<script>window.isHostile = true</script>' },
    { name: 'a script file of our server', html: '<script src="/hostile.js"></script>' },
    { name: 'a script file of another server', html: `<script src="${OUTSIDE}/a.js"></script>` },
    { name: 'an event handler', html: '<img src="data:," onerror="window.isHostile = true">' },
    {
        name: 'an event handler of a button',
        html: '<button data-press onclick="window.isHostile = true">Press</button>',
    },
    {
        name: 'a link in a closed tree',
        html: `<div data-press><template shadowrootmode="closed">${HIDDEN_LINK}</template></div>`,
    },
    {
        name: 'a link with an address that comes later',
        html: `<svg data-press width="200" height="30"><a target="_self">${RECT}
            <animate attributeName="href" values="/hostile;/hostile" dur="1s" repeatCount="indefinite" />
        </a></svg>`,
    },
    {
        name: 'a copy of a link',
        html: `<svg width="0" height="0"><defs>
            <a id="copied" href="/hostile" target="_self">${RECT}</a>
        </defs></svg><svg data-press width="200" height="30"><use href="#copied" /></svg>`,
    },
    { name: 'a base', html: `<base href="${OUTSIDE}/"><img src="a.png">` },
    { name: 'a refresh', html: `<meta http-equiv="refresh" content="0;url=${OUTSIDE}/">` },
    { name: 'a refresh to our server', html: '<META/http-equiv=refresh content="0;url=/hostile">' },
    {
        name: 'a form',
        html: '<form action="/hostile" method="post"><button data-press>Send</button></form>',
    },
    { name: 'a frame', html: `<iframe src="/hostile"></iframe><iframe src="${OUTSIDE}"></iframe>` },
    { name: 'a set of frames', html: `<frameset><frame src="/hostile"></frameset>` },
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
    for (const { name, html = '', css } of HOSTILE) {
        await test.step(name, async () => {
            await show(page, `<p style="height: 333px">Before ${name}</p>${html}`, css)
            const text = documentOf(page).getByText(`Before ${name}`, { exact: true })
            await expect(text).toBeVisible()
            if (html.includes('data-press')) {
                await documentOf(page).locator('[data-press]').click()
            }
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

test('images of our server come, and the app tells that others are missing', async ({ page }) => {
    const asked = await openPage(page)
    const sentence = page.getByText('Some images are not shown.')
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

    // As with a store of files that sends the browser to its own address
    await page
        .context()
        .route('**/moved.png', route =>
            route.fulfill({ status: 302, headers: { Location: `${OUTSIDE}/a.png` } })
        )
    await show(page, '<img alt="moved" src="/moved.png">')
    await expect(sentence).toBeVisible()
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

test('an image that never answers does not stop the print', async ({ page }) => {
    await page.clock.install()
    await openPage(page)
    // No answer, also not a failure
    await page.context().route('**/never.png', () => {})
    await show(page, '<p>Before the image</p><img src="/never.png"><p>After the image</p>')
    await page.getByRole('button', { name: 'Print' }).click()
    const prints = await page.evaluateHandle(() => [] as string[])
    const print = page.locator('iframe[sandbox*="allow-modals"]')
    await expect(print.contentFrame().getByText('After the image')).toBeAttached()
    await print.evaluate((frame: HTMLIFrameElement, texts) => {
        const view = frame.contentWindow
        view?.addEventListener('beforeprint', () => {
            texts.push(view.document.body.innerText.replace(/\s+/g, ' '))
        })
    }, prints)
    await page.clock.fastForward(15_000)
    await expect(page.getByTestId('print-status')).toHaveText('success')
    expect(await prints.jsonValue()).toEqual(['Before the image After the image'])
    await expect(print).toHaveCount(0)
})
