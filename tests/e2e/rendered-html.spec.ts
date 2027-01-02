// A fragment of HTML with the text of other users: how the app shows it, what a hostile one cannot do, and the print. The
// page is `routes/document.tsx` of the fixture package `filestub`. A document that a route makes is in `file-viewer.spec.ts`.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login } from './helpers'

/** The package has no entry in the rail, so the sign-in opens its page by the address. */
const PAGE = '/a/filestub/document'
const OUTSIDE = 'https://outside.test'
const PIXEL =
    'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/%3E'

const RECT = '<rect width="200" height="30" />'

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

/** An image that fails again and again, with no script. */
const REPEATED_LOAD = `<svg width="20" height="20"><image width="10" height="10">
    <animate attributeName="href" values="data:,a;data:,b" dur="0.1s" repeatCount="indefinite" />
</image></svg>`

/** `most`: the changes of the height that the test permits. */
const LOOPS = [
    { name: 'grows a little', css: '.loop { height: calc(100vh + 1px) }', most: 10 },
    { name: 'doubles', css: '.loop { height: 200vh }', most: 10 },
    {
        name: 'changes between two heights',
        css: '.loop { height: 700px } @media (min-height: 500px) { .loop { height: 300px } }',
        most: 10,
    },
    {
        name: 'doubles with each load of an image',
        html: REPEATED_LOAD,
        css: '.loop { height: 200vh }',
        most: 10,
    },
    {
        name: 'changes between two heights with each load of an image',
        html: REPEATED_LOAD,
        css: '.loop { height: 700px } @media (min-height: 500px) { .loop { height: 300px } }',
        most: 10,
    },
    {
        name: 'changes between two fonts',
        css: `@font-face { font-family: low; src: url("data:font/woff2,low") }
            @font-face { font-family: high; src: url("data:font/woff2,high") }
            .loop { height: 700px; font-family: low }
            @media (min-height: 500px) { .loop { height: 300px; font-family: high } }`,
        most: 30,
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

test('the frame shows all of a part that a user opens many times', async ({ page }) => {
    await openPage(page)
    const css = 'summary { height: 50px } .part { height: 900px }'
    await show(page, '<details><summary>More</summary><div class="part">Part</div></details>', css)
    await expect(frameOf(page)).toHaveCSS('height', '50px')
    const more = documentOf(page).getByText('More')
    // With no wait between: 9 times open and 8 times closed
    for (let press = 0; press < 17; press++) await more.click()
    await expect(frameOf(page)).toHaveCSS('height', '950px')
    await more.click()
    await expect(frameOf(page)).toHaveCSS('height', '50px')
})

/** Gives the place of the document each width for a moment, as a drag of the window or a panel that moves. */
const dragTo = (page: Page, widths: number[]) =>
    page.getByTestId('page').evaluate(async (place, all) => {
        for (const width of all) {
            Object.assign(place.style, { width: `${width}px`, maxWidth: `${width}px` })
            // The frame draws in its own process, and it must see each width
            for (let drawn = 0; drawn < 2; drawn++) await new Promise(requestAnimationFrame)
        }
    }, widths)

const stepsOf = (from: number, to: number, step: number) =>
    Array.from({ length: Math.abs(to - from) / step + 1 }, (_, index) =>
        from < to ? from + index * step : from - index * step
    )

const DRAGS = [
    ...[4, 10].map(step => ({
        name: `a drag of the window in steps of ${step} px`,
        widths: [...stepsOf(1200, 600, step), ...stepsOf(600, 1200, step)],
    })),
    {
        name: 'a panel that opened and closed 6 times',
        // 0.2 s for each way
        widths: Array.from({ length: 6 }, () => [
            ...stepsOf(1200, 900, 25),
            ...stepsOf(900, 1200, 25),
        ]).flat(),
    },
]
for (const { name, widths } of DRAGS) {
    test(`the height is right after ${name}`, async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 900 })
        await openPage(page)
        await show(page, '<div class="part">Part</div>', '.part { aspect-ratio: 2 }')
        await dragTo(page, widths)
        await expect(frameOf(page)).toHaveCSS('width', '1200px')
        await expect(frameOf(page)).toHaveCSS('height', '600px')
        // It can still change
        await dragTo(page, stepsOf(1200, 600, 50))
        await expect(frameOf(page)).toHaveCSS('height', '300px')
    })
}

test('the height is right after a drag of the window with pauses', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await openPage(page)
    await show(page, '<div class="part">Part</div>', '.part { aspect-ratio: 2 }')
    for (let part = 0; part < 5; part++) {
        await dragTo(page, [...stepsOf(1200, 900, 10), ...stepsOf(900, 1200, 10)])
        // The script of core measures again after 1 s, and the document is right 1 s after that. The drag goes on between
        await page.waitForTimeout(1400)
    }
    await dragTo(page, stepsOf(1200, 1100, 10))
    await expect(frameOf(page)).toHaveCSS('height', '550px')
})

test('the height is right after changes that no event tells', async ({ page }) => {
    await openPage(page)
    const css = '.part { height: 100px } .part:hover { height: 300px }'
    await show(page, '<div class="part">Part</div><p>After</p>', css)
    await expect(frameOf(page)).toHaveCSS('height', /^1[0-9]{2}px$/)
    const before = await frameOf(page).evaluate(frame => frame.clientHeight)
    for (let turn = 0; turn < 7; turn++) {
        await documentOf(page).getByText('Part').hover()
        await expect(frameOf(page)).toHaveCSS('height', `${before + 200}px`)
        await page.getByRole('button', { name: 'Print' }).hover()
        await expect(frameOf(page)).toHaveCSS('height', `${before}px`)
    }
})

/** Counts the messages of the frame from now on. */
async function countMessages(page: Page) {
    await page.evaluate(() => {
        const told: unknown[] = []
        Object.assign(window, { told })
        window.addEventListener('message', ({ data }) => told.push(data))
    })
    return () => page.evaluate(() => Reflect.get(window, 'told').length)
}

/** The count after 2 s with no new one: more than the 1 s after which the script of core measures again. */
async function countAtRest(page: Page, count: () => number | Promise<number>) {
    let before = -1
    let now = await count()
    while (before !== now) {
        await page.waitForTimeout(2000)
        before = now
        now = await count()
        // It has no end, and the test fails with this number
        if (now > 1000) break
    }
    return now
}

test('an animation with no end does not send messages with no end', async ({ page }) => {
    await openPage(page)
    const count = await countMessages(page)
    const css = `@keyframes a { 0% { height: 300px } 50% { height: 700px } }
        .part { animation: a 0.1s steps(1) infinite }`
    await show(page, '<div class="part">Part</div>', css)
    await expect(documentOf(page).getByText('Part')).toBeVisible()
    await page.waitForTimeout(3000)
    expect(await count()).toBeLessThan(10)
})

test('a popover that moves its button has an end with the pointer at rest', async ({ page }) => {
    await openPage(page)
    const css = `button { display: block; height: 40px; interest-delay: 0s }
        body:has(:popover-open) button { margin-top: 300px }`
    await show(page, '<button interestfor="pp">More</button><div id="pp" popover>Part</div>', css)
    const button = documentOf(page).getByRole('button', { name: 'More' })
    await button.evaluate(node => {
        const root = node.ownerDocument.documentElement
        const note = () => {
            root.dataset.toggles = String(Number(root.dataset.toggles ?? 0) + 1)
        }
        node.ownerDocument.addEventListener('toggle', note, true)
    })
    const count = await countMessages(page)
    const box = await button.boundingBox()
    if (box === null) throw new Error('no place for the pointer')
    await page.mouse.move(box.x + 20, box.y + 20)
    await page.waitForTimeout(3000)
    // The control: the popover itself goes on
    const toggles = await documentOf(page).locator('html').getAttribute('data-toggles')
    expect(Number(toggles)).toBeGreaterThan(50)
    expect(await countAtRest(page, count)).toBeLessThan(60)
})

/**
 * 40 steps in 1.8 s of an animation of 4.5 s, and then none. A document that is cut at the end of a burst needs a rest of
 * more than 2 s: after 1 s it gets its height, and 1 s later the script of core sees that it is right.
 */
const burstOf = (rule: (step: number) => string) =>
    Array.from({ length: 40 }, (_, step) => `${step}% { ${rule(step)} }`).join(' ')

// Each one fails again and again, at its own time
const IMAGES_THAT_FAIL = Array.from(
    { length: 30 },
    (_, index) => `<image width="10" height="10"><animate attributeName="href"
        values="data:,a;data:,b" dur="0.4s" begin="${index * 13}ms" repeatCount="indefinite" /></image>`
)

/** What comes again in each burst, and is a cause. */
const BURSTS = [
    {
        name: 'with images that load again',
        html: `<svg width="20" height="20">${IMAGES_THAT_FAIL.join('')}</svg>`,
    },
    {
        name: 'with an end of an animation at each second step',
        html: '<div class="shown"><b>Short</b></div>',
        // The short animation starts again each time that its parent shows
        css: `@keyframes show { ${burstOf(step => `display: ${step % 2 ? 'none' : 'block'}`)}
                100% { display: none } }
            @keyframes short { to { opacity: 0.5 } }
            .shown { position: absolute; top: 0; animation: show 4.5s steps(1) infinite }
            .shown b { animation: short 1ms }`,
    },
]
for (const { name, html, css = '' } of BURSTS) {
    test(`an animation that rests between its bursts gets few messages, ${name}`, async ({
        page,
    }) => {
        await openPage(page)
        const count = await countMessages(page)
        const heights = burstOf(step => `height: ${300 + step + (step % 2) * 50}px`)
        await show(
            page,
            `<div class="part">Part</div>${html}`,
            `@keyframes a { ${heights} 100% { height: 389px } }
            .part { height: 300px; animation: a 4.5s steps(1) infinite } ${css}`
        )
        await expect(documentOf(page).getByText('Part')).toBeVisible()
        // The first turn uses up the images and the causes of the start, and then two turns count
        await page.waitForTimeout(4500)
        const before = await count()
        await page.waitForTimeout(9000)
        expect((await count()) - before).toBeLessThan(45)
    })
}

test('a scroll bar that comes and goes with the height has an end', async ({ page }) => {
    await openPage(page)
    const count = await countMessages(page)
    const width = await frameOf(page).evaluate(frame => frame.clientWidth)
    const css = `.part { height: 510px }
        @media (max-width: ${width - 10}px) { .part { height: 490px } }`
    await show(page, '<div class="part">Part</div>', css)
    await expect(frameOf(page)).toHaveCSS('height', '510px')
    // The browser of the tests shows no bar that takes room, as those of some systems do. This takes the same room. Each
    // document has a new frame, so it starts after the document came.
    await frameOf(page).evaluate((frame, width) => {
        new ResizeObserver(() => {
            frame.style.maxWidth = frame.clientHeight > 500 ? `${width - 20}px` : ''
        }).observe(frame)
    }, width)
    await expect.poll(count).toBeGreaterThan(8)
    // A pointer at rest is no input, also when the document changes below it
    await documentOf(page)
        .getByText('Part')
        .hover({ position: { x: 5, y: 5 }, force: true })
    expect(await countAtRest(page, count)).toBeLessThan(60)
})

test('a document on a device cannot start its changes again with its own width', async ({
    page,
    browser,
}) => {
    await openPage(page)
    await show(
        page,
        `</div><div class="w"></div><div class="loop">Loop</div>`,
        // A page gets no wider than 4 times its first width, so it goes up to there, with a new width all the time
        `@keyframes w { from { width: 391px } to { width: 1550px } }
        .w { height: 1px; animation: w 30s linear infinite }
        .loop { height: 700px } @media (min-height: 500px) { .loop { height: 300px } }`
    )
    await expect(documentOf(page).getByText('Loop')).toBeVisible()
    const html = (await frameOf(page).getAttribute('srcdoc')) ?? ''
    // In a web view the document is the page itself, and there a wide part makes `innerWidth` greater
    const context = await browser.newContext({
        isMobile: true,
        viewport: { width: 390, height: 120 },
    })
    const view = await context.newPage()
    const heights: number[] = []
    const widths = new Set<number>()
    await view.exposeFunction('tellDevice', async (text: string, width: number) => {
        const { height } = JSON.parse(text)
        heights.push(height)
        widths.add(width)
        await view.setViewportSize({ width: 390, height })
    })
    // `setContent` keeps the window
    await view.evaluate(() => {
        const postMessage = (text: string) =>
            Reflect.get(window, 'tellDevice')(text, window.innerWidth)
        Object.assign(window, { ReactNativeWebView: { postMessage } })
    })
    await view.setContent(html)
    // 300 new widths, 20 of the budget, and the repairs. Each can also say that the document is cut.
    expect(await countAtRest(view, () => heights.length)).toBeLessThan(660)
    expect(widths.size).toBeGreaterThan(5)
    await context.close()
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

for (const { name, html = '', css, most } of LOOPS) {
    test(`the frame stops when a document that follows its height ${name}`, async ({ page }) => {
        await openPage(page)
        await show(page, `<div class="loop">Loop</div>${html}`, css)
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
        expect(heights.length).toBeLessThan(most)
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
        `<a href=" #end">Down</a><a href="${OUTSIDE}/a?b=1"><b>Out</b></a>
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
    // the address is the subject: the tab has the address of the link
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
        <a name="part"><details><summary>More</summary>Inside</details><input type="checkbox"></a>
        <label><math><mtext>Plain</mtext></math><input type="checkbox" aria-label="By formula"></label>
        <label><svg data-testid="icon" width="20" height="20"><image href='${PIXEL}' width="20" height="20" />
        </svg><input type="checkbox" aria-label="By image"></label>`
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
    await inside.getByRole('checkbox').first().check()
    await inside.getByText('Plain').click()
    await expect(inside.getByLabel('By formula')).toBeChecked()
    await inside.getByTestId('icon').click()
    await expect(inside.getByLabel('By image')).toBeChecked()
})

test('each button of a mouse acts on a link only through the app', async ({ page }) => {
    await openPage(page)
    await show(page, `<a href="${OUTSIDE}/a" target="_self">Out</a>`)
    const opened: Page[] = []
    page.context().on('page', tab => opened.push(tab))
    const link = documentOf(page).getByText('Out')
    await link.click({ button: 'right' })
    const tab = page.waitForEvent('popup')
    await link.click({ button: 'middle' })
    // the address is the subject: the tab has the address of the link
    await expect(await tab).toHaveURL(`${OUTSIDE}/a`)
    // The second press of a double press opens nothing
    await page.waitForTimeout(1100)
    await link.dblclick()
    await expect.poll(() => opened.length).toBe(2)
    await page.waitForTimeout(500)
    expect(opened).toHaveLength(2)
    await expect(link).toBeVisible()
})

/** What the script of core and a browser read of a document. A named image hides each one on `document`. */
const DOCUMENT_NAMES = [
    'getElementById',
    'getElementsByName',
    'querySelector',
    'querySelectorAll',
    'addEventListener',
    'fonts',
    'baseURI',
    'body',
    'documentElement',
    'defaultView',
]

test('the names of a document take no function from the script of core', async ({ page }) => {
    await openPage(page)
    const images = DOCUMENT_NAMES.map(name => `<img name="${name}" id="${name}" src='${PIXEL}'>`)
    const windowNames = ['innerWidth', 'parent', 'ResizeObserver', 'Element', 'ReactNativeWebView']
    const forms = windowNames.map(name => `<form id="${name}"><input name="postMessage"></form>`)
    // The parser gives the attributes of a second `<html>` and `<body>` to the real ones
    await show(
        page,
        `<html id="surface"><body id="surface"><details><summary>More</summary><p class="more">Inside</p></details>
        <a href="#end">Down</a> <a href="/a?b=1">Own</a>${images.join('')}${forms.join('')}
        <div class="low">Low</div><form id="end"><input name="scrollIntoView">End</form>`,
        '.low { position: absolute; top: 2900px; height: 100px } .more { height: 3500px } #end { margin-top: 2000px }'
    )
    await expect(frameOf(page)).toHaveCSS('height', '3000px')
    const inside = documentOf(page)
    await inside.getByText('Down').click()
    await expect(inside.getByText('End')).toBeInViewport()
    const tab = page.waitForEvent('popup')
    await inside.getByText('Own', { exact: true }).click()
    // the address is the subject: a relative link gets the address of the server
    await expect(await tab).toHaveURL(/\/a\?b=1$/)
    await inside.getByText('More').click()
    await expect(frameOf(page)).toHaveCSS('height', /^[5-6]\d\d\dpx$/)
})

test('no link can name the place where it opens', async ({ page }) => {
    await openPage(page)
    await show(
        page,
        `<a href="/hostile" target="_self">Link</a><map><area href="/hostile" target="_top"></map>
        <form><input name="setAttribute"><a href="/hostile" target="_parent">In a form</a></form>
        <svg><a href="/hostile">${RECT}</a></svg>`
    )
    const links = documentOf(page).locator('a, area')
    await expect(links).toHaveCount(4)
    // The device refuses a new window with no question to the app, and the sandbox of the web too. See `HtmlSurface`.
    for (const link of await links.all()) await expect(link).toHaveAttribute('target', '_blank')
})

// A link that the script of core cannot see, or whose address it cannot read
// With no closed tree it is a link as each other one, so it has an address that the app does not open
const HIDDEN_LINK = '<a href="about:blank#hostile" target="_self" style="display: block">Link</a>'

/** What a script reads of a node. A control with such a name hides it on its form. */
const NODE_NAMES = [
    'hasAttribute',
    'getAttribute',
    'namespaceURI',
    'localName',
    'tagName',
    'nodeType',
    'nodeName',
    'parentNode',
    'parentElement',
    'closest',
    'matches',
    'href',
    'constructor',
    'toString',
    'call',
]
const controls = (names: string[]) => names.map(name => `<input type="hidden" name="${name}">`)
const CONTROLS = controls(NODE_NAMES).join('')
const TO_HOSTILE = 'href="about:blank#hostile" target="_self"'

/** The step presses the element with `data-press`, by its place: a selector does not see into a closed tree. */
interface Fragment {
    name: string
    html?: string
    css?: string
}

const CLOBBERED: Fragment[] = [
    ...NODE_NAMES.map(name => ({
        name: `a form in a link, with a control ${name}`,
        html: `<a ${TO_HOSTILE}><form>${controls([name])}<span data-press>Read more</span></form></a>`,
    })),
    {
        name: 'a link in a form',
        html: `<form>${CONTROLS}<a ${TO_HOSTILE} data-press>Read more</a></form>`,
    },
    {
        name: 'a button of a form in a link',
        html: `<a ${TO_HOSTILE}><form action="/hostile">${CONTROLS}<button data-press>Send</button></form></a>`,
    },
    {
        name: 'a form in a link of an SVG',
        html: `<svg width="200" height="60"><a ${TO_HOSTILE}><foreignObject width="200" height="60">
            <form>${CONTROLS}<span data-press>Read more</span></form></foreignObject></a></svg>`,
    },
    {
        name: 'a form in a link of MathML',
        html: `<math><mtext href="about:blank#hostile"><a ${TO_HOSTILE}><form>${CONTROLS}
            <span data-press>Read more</span></form></a></mtext></math>`,
    },
    {
        name: 'nested names on the document and the window',
        html: `<form name="getElementById" id="Element"><input name="call"><input name="bind"></form>
            <form name="addEventListener" id="Event"><input name="call"><input name="prototype"></form>
            <a ${TO_HOSTILE}><form>${CONTROLS}<span data-press>Read more</span></form></a>`,
    },
]

const HOSTILE: Fragment[] = [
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
test('a hostile fragment runs no script, asks no other server and stays in its place', ({ page }) =>
    tryAll(page, HOSTILE))

test('no name in a fragment turns off the guard of its links', ({ page }) =>
    tryAll(page, CLOBBERED, { isEachPrevented: true }))

async function tryAll(page: Page, fragments: Fragment[], { isEachPrevented = false } = {}) {
    const asked = await openPage(page)
    const opened: string[] = []
    page.context().on('page', () => opened.push('a new tab'))
    page.on('framenavigated', frame => {
        // The browser shows its own error page in a frame of the fragment that the policy blocks
        const isBlocked =
            frame.url().startsWith('chrome-error:') && frame.parentFrame()?.url() === 'about:srcdoc'
        if (frame.url() !== 'about:srcdoc' && !isBlocked) opened.push(frame.url())
    })
    for (const { name, html = '', css } of fragments) {
        await test.step(name, async () => {
            await show(page, `<p style="height: 333px">Before ${name}</p>${html}`, css)
            const text = documentOf(page).getByText(`Before ${name}`, { exact: true })
            await expect(text).toBeVisible()
            if (html.includes('data-press')) {
                const pressed = documentOf(page).locator('[data-press]')
                await pressed.scrollIntoViewIfNeeded()
                const box = await pressed.boundingBox()
                if (box === null) throw new Error('no place to press')
                await text.evaluate(() => {
                    const note = (event: Event) =>
                        Object.assign(window, { isPrevented: event.defaultPrevented })
                    // The fragment can hide the function of the window or the document
                    EventTarget.prototype.addEventListener.call(window, 'click', note)
                })
                // Not `click()`: it goes up by `parentElement`, and with a control of that name it never gets to the end
                await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
            }
            // A refresh starts after the load
            const isHostile = await text.evaluate(
                () => new Promise(resolve => setTimeout(() => resolve('isHostile' in window), 250))
            )
            expect(isHostile).toBe(false)
            // The new window of a link does not count: this is the first protection
            if (isEachPrevented) {
                expect(await text.evaluate(() => Reflect.get(window, 'isPrevented'))).toBe(true)
            }
            expect({ asked, opened }).toEqual({ asked: [], opened: [] })
            // The script of core still works
            await expect(frameOf(page)).toHaveCSS('height', /^3[3-9]\dpx$|^[45]\d\dpx$/)
        })
    }
}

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

const SCRIPT = '**/html-surface.js'
const silentSentence = (page: Page) =>
    page.getByRole('alert').getByText('This document cannot be shown here.')

/** The ends of the load of the frame with this text, which the app sees at the same time. */
async function countLoads(page: Page, text: string) {
    await page.evaluate(() => {
        const loads: string[] = []
        Object.assign(window, { loads })
        const onLoad = ({ target }: Event) => {
            if (target instanceof HTMLIFrameElement) loads.push(target.srcdoc)
        }
        document.addEventListener('load', onLoad, true)
    })
    const countOf = (text: string) =>
        (Reflect.get(window, 'loads') as string[]).filter(page => page.includes(text)).length
    return () => page.evaluate(countOf, text)
}

/** From now on, the time of the page goes on only by `runFor`. A slow machine cannot bring the sentence early. */
const stopClock = (page: Page) => page.clock.pauseAt(Date.now() + 60_000)

const retryButton = (page: Page) => page.getByRole('button', { name: 'Try again' })

test('a loader is over the frame until the document tells its height', async ({ page }) => {
    await openPage(page)
    const answers: (() => Promise<void>)[] = []
    await page.context().route(SCRIPT, route => {
        answers.push(() => route.continue())
    })
    // The page has an empty document of its start, which can tell its state at any time
    const told = async () => (await page.getByTestId('shown').textContent()) ?? ''
    await show(page, '<div style="height: 500px">Slow</div>')
    await expect.poll(() => answers.length).toBeGreaterThan(0)
    const loader = page.getByRole('progressbar', { name: 'Loading' })
    await expect(loader).toHaveCount(1)
    await expect(frameOf(page)).toHaveCSS('height', '120px')
    // A blank frame takes no key, and a screen reader does not see it
    await expect(frameOf(page)).toHaveAttribute('inert', '')
    const before = await told()

    await page.context().unroute(SCRIPT)
    for (const answer of answers) await answer()
    await expect(frameOf(page)).toHaveCSS('height', '500px')
    await expect(loader).toHaveCount(0)
    await expect(frameOf(page)).not.toHaveAttribute('inert')
    await expect.poll(told).toBe(`${before} document`.trim())
})

test('a sentence is in place of a document whose script did not come, until the user tries again', async ({
    page,
}) => {
    await page.clock.install()
    await openPage(page)
    const loads = await countLoads(page, 'The document')
    await page.context().route(SCRIPT, route => route.abort())
    await stopClock(page)
    await show(page, '<div style="height: 700px">The document</div>')
    await expect.poll(loads).toBeGreaterThan(0)
    await page.clock.runFor(2999)
    await expect(silentSentence(page)).toBeHidden()
    await page.clock.runFor(1)
    // The user is in a browser already, so it does not send them to one
    await expect(page.getByRole('alert')).toHaveText(
        'This document cannot be shown here. Download it.'
    )
    await expect(frameOf(page)).toHaveCount(0)
    const retry = retryButton(page)
    // It takes the focus only when the place of the document had it
    await expect(retry).not.toBeFocused()

    const before = await loads()
    await retry.focus()
    await page.keyboard.press('Enter')
    await expect(frameOf(page)).toBeVisible()
    await expect(silentSentence(page)).toBeHidden()
    const place = page.locator(':focus').filter({ has: frameOf(page) })
    await expect(place).toHaveJSProperty('tabIndex', -1)
    await expect.poll(loads).toBeGreaterThan(before)
    await page.clock.runFor(3000)
    await expect(silentSentence(page)).toBeVisible()
    await expect(retry).toBeFocused()

    await page.context().unroute(SCRIPT)
    await page.keyboard.press('Enter')
    await expect(frameOf(page)).toHaveCSS('height', '700px')
    await page.clock.runFor(10_000)
    await expect(silentSentence(page)).toBeHidden()
    await expect(frameOf(page)).toHaveCSS('height', '700px')
    await expect(place).toHaveJSProperty('tabIndex', -1)
})

test('the sentence does not take the focus from another part of the page', async ({ page }) => {
    await page.clock.install()
    await openPage(page)
    const loads = await countLoads(page, '<p>Text')
    await page.context().route(SCRIPT, route => route.abort())
    await stopClock(page)
    await show(page, '<p>Text</p>')
    await expect.poll(loads).toBeGreaterThan(0)
    await page.clock.runFor(3000)
    const before = await loads()
    await retryButton(page).click()
    await expect.poll(loads).toBeGreaterThan(before)
    const field = page.getByLabel('CSS', { exact: true })
    await field.focus()
    await page.clock.runFor(3000)
    await expect(silentSentence(page)).toBeVisible()
    await expect(field).toBeFocused()
})

test('the next document has no sentence of the last one', async ({ page }) => {
    await page.clock.install()
    await openPage(page)
    const loads = await countLoads(page, '<p>First')
    await page.context().route(SCRIPT, route => route.abort())
    await stopClock(page)
    await show(page, '<p>First</p>')
    await expect.poll(loads).toBeGreaterThan(0)
    await page.clock.runFor(3000)
    await expect(silentSentence(page)).toBeVisible()
    await page.context().unroute(SCRIPT)
    await show(page, '<div style="height: 300px">Second</div>')
    await expect(frameOf(page)).toHaveCSS('height', '300px')
    await page.clock.runFor(10_000)
    await expect(silentSentence(page)).toBeHidden()
})

test('a document whose script or image is slow gets no sentence', async ({ page }) => {
    await page.clock.install()
    await openPage(page)
    const answers: (() => Promise<void>)[] = []
    await page.context().route(SCRIPT, route => {
        answers.push(() => route.continue())
    })
    await show(page, '<div style="height: 500px">Slow</div>')
    await expect.poll(() => answers.length).toBeGreaterThan(0)
    await page.clock.runFor(10_000)
    await expect(silentSentence(page)).toBeHidden()
    await page.context().unroute(SCRIPT)
    for (const answer of answers) await answer()
    await expect(frameOf(page)).toHaveCSS('height', '500px')

    await page.context().route('**/never.png', () => {})
    await show(page, '<div style="height: 600px">Text</div><img src="/never.png" hidden>')
    await expect(frameOf(page)).toHaveCSS('height', '600px')
    await page.clock.runFor(10_000)
    await expect(silentSentence(page)).toBeHidden()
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

const SQUARE = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'
/** An image that the script of the frame loads, and not the browser. */
const queued = (src: string) => `<img data-surface-src="${src}" style="display: block">`
const widthsOf = (page: Page) =>
    documentOf(page)
        .locator('img')
        .evaluateAll(images => images.map(image => (image as HTMLImageElement).naturalWidth))

test('the frame loads the pictures of its own attribute a few at a time, in order', async ({
    page,
}) => {
    await openPage(page)
    const asked: string[] = []
    const waiting: (() => Promise<void>)[] = []
    await page.context().route('**/queued-*.svg', route => {
        asked.push(new URL(route.request().url()).pathname)
        waiting.push(() => route.fulfill({ contentType: 'image/svg+xml', body: SQUARE }))
    })
    await page.getByLabel('Images at once').fill('3')
    const names = Array.from({ length: 8 }, (_, at) => `/queued-${at}.svg`)
    await show(page, names.map(queued).join(''))
    for (let answered = 0; answered < names.length; answered += 1) {
        // Never more than 3 at one time
        await expect.poll(() => asked.length).toBe(Math.min(names.length, answered + 3))
        await waiting[answered]?.()
    }
    expect(asked).toEqual(names)
    await expect.poll(() => widthsOf(page)).toEqual(names.map(() => 10))
    // The document follows the pictures
    await expect(frameOf(page)).toHaveCSS('height', '80px')
})

test('the frame asks again for a picture that fails, and ends', async ({ page }) => {
    // The test moves the clock, so the waits between tries need no real time
    await page.clock.install()
    await openPage(page)
    const count = { late: 0, dead: 0 }
    await page.context().route('**/late.svg', route => {
        count.late += 1
        return count.late < 3
            ? route.fulfill({ status: 429 })
            : route.fulfill({ contentType: 'image/svg+xml', body: SQUARE })
    })
    await page.context().route('**/dead.svg', route => {
        count.dead += 1
        return route.fulfill({ status: 502 })
    })
    await page.getByLabel('Images at once').fill('1')
    await show(page, `${queued('/dead.svg')}${queued('/late.svg')}`)
    // Small steps: the wait for a next try starts only after the last one failed
    await expect
        .poll(
            async () => {
                await page.clock.runFor(250)
                return { ...count }
            },
            { intervals: [50] }
        )
        .toEqual({ late: 3, dead: 5 })
    // A picture that does not come gets an empty text, so no mark of a broken image stays
    await expect(documentOf(page).locator('img').first()).toHaveAttribute('alt', '')
    await expect.poll(() => widthsOf(page)).toEqual([0, 10])
    // Longer than each wait before a next try: no more tries come
    await page.clock.runFor(10_000)
    expect(count).toEqual({ late: 3, dead: 5 })
})

test('a picture that never answers gives its place to the next one after 30 seconds', async ({
    page,
}) => {
    await page.clock.install()
    await openPage(page)
    const asked: string[] = []
    await page.context().route('**/silent.svg', () => {
        asked.push('silent')
    })
    await page.context().route('**/next.svg', route => {
        asked.push('next')
        return route.fulfill({ contentType: 'image/svg+xml', body: SQUARE })
    })
    await page.getByLabel('Images at once').fill('1')
    await show(page, `${queued('/silent.svg')}${queued('/next.svg')}`)
    await expect.poll(() => asked).toEqual(['silent'])
    await page.clock.fastForward(30_000)
    await expect.poll(() => asked).toContain('next')
    await expect.poll(() => widthsOf(page)).toEqual([0, 10])
})

test('the app learns when a frame loads the same document again, and not for a new one', async ({
    page,
}) => {
    await openPage(page)
    const count = page.getByTestId('loads-again')
    await show(page, '<p>First</p>')
    await expect(documentOf(page).getByText('First')).toBeVisible()
    await show(page, '<p>Second</p>')
    await expect(documentOf(page).getByText('Second')).toBeVisible()
    await expect(count).toHaveText('0')
    // As a browser does with a frame that it loads again
    await frameOf(page).evaluate((frame: HTMLIFrameElement) => {
        const text = frame.srcdoc
        frame.srcdoc = text
    })
    await expect(count).toHaveText('1')
})

test('with no number for its pictures, the frame does not read the attribute', async ({ page }) => {
    await openPage(page)
    let asked = 0
    await page.context().route('**/queued.svg', route => {
        asked += 1
        return route.fulfill({ contentType: 'image/svg+xml', body: SQUARE })
    })
    await show(page, `${queued('/queued.svg')}<p>Text</p>`)
    await expect(documentOf(page).getByText('Text')).toBeVisible()
    await expect(documentOf(page).locator('img')).not.toHaveAttribute('src')
    expect(asked).toBe(0)
})

test('the attribute of a sender loads nothing from another server', async ({ page }) => {
    const asked = await openPage(page)
    await page.getByLabel('Images at once').fill('4')
    await show(page, queued(`${OUTSIDE}/pixel.png`))
    await expect(page.getByText('Some images are not shown.')).toBeVisible()
    await expect(documentOf(page).locator('img')).toHaveAttribute('alt', '')
    expect(asked).toEqual([])
})
