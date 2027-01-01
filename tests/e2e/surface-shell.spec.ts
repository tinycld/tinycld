// The page of the web view on Android (`surfaceShell`): the document in a frame that can load no address, also when the app is
// busy or the script of core did not come. A stand-in has the place of `ReactNativeWebView`, in each frame, as the library
// gives it. This runs in Chromium and not in the web view of a device: `docs/v1/native-trial.md` has the steps for that.
import type { Browser, Page } from '@playwright/test'
import { surfaceDocument } from '@tinycld/core/client/internal/file-viewer/surface-document'
import { surfaceShell } from '@tinycld/core/client/internal/file-viewer/surface-shell'
import { expect, type TestServer, test } from './harness/test'

const OUTSIDE = 'https://outside.test'
/**
 * The server as the document names it. Not its address on this computer: Chromium refuses that to a page with no address of
 * its own. The web view of Android has this rule turned off (`aw_field_trials.cc`).
 */
const ORIGIN = 'https://app.test'
const RECT = '<rect width="200" height="30" />'
const WIDTH = 390

const documentOf = (view: Page) => view.frameLocator('iframe')

interface Told {
    text: string
    isTop: boolean
}

/** A page as the web view of a phone has it: a text of the app, with no address. */
async function openView(browser: Browser, server: TestServer, { hasScript = true } = {}) {
    const context = await browser.newContext({
        isMobile: true,
        hasTouch: true,
        viewport: { width: WIDTH, height: 120 },
    })
    /** The requests that a document must not start. */
    const asked: string[] = []
    await context.route(/outside\.test/, route => {
        asked.push(route.request().url())
        return route.fulfill({ contentType: 'text/html', body: 'Hostile' })
    })
    await context.route(`${ORIGIN}/**`, async route => {
        if (!hasScript) return route.abort()
        const url = server.url.replace(/\/$/, '') + new URL(route.request().url()).pathname
        return route.fulfill({ response: await route.fetch({ url }) })
    })
    const view = await context.newPage()
    const told: Told[] = []
    await view.exposeFunction('tellDevice', (text: string, isTop: boolean) => {
        told.push({ text, isTop })
    })
    await view.addInitScript(() => {
        const postMessage = (text: string) =>
            Reflect.get(window, 'tellDevice')(text, window === window.top)
        Object.assign(window, { ReactNativeWebView: { postMessage } })
    })
    // full load: a page with no app, as the web view of a phone has it
    await view.goto('about:blank')
    /** The pages that took the place of the view or came beside it. */
    const opened: string[] = []
    context.on('page', () => opened.push('a new window'))
    view.on('framenavigated', frame => {
        if (/^(?:https?|data):/.test(frame.url())) opened.push(frame.url())
    })
    return { context, view, asked, opened, told }
}

/**
 * The messages that have the key of the document, which the app asks for. Not with `readSurfaceMessage` of core: Node does
 * not find the packages that its module imports.
 */
const messagesOf = (told: Told[], key: string) =>
    told.map(({ text }) => JSON.parse(text)).filter(message => message.key === key)

/** By its place, as a finger: a selector does not see into a closed tree. */
async function press(view: Page) {
    const box = await documentOf(view).locator('[data-press]').first().boundingBox()
    if (box === null) throw new Error('no place to press')
    await view.touchscreen.tap(box.x + 20, box.y + box.height / 2)
}

test('the shell gives the messages of the document to the app', async ({ browser, server }) => {
    const { context, view, asked, opened, told } = await openView(browser, server)
    const { page, key } = surfaceDocument({
        html: `<a href="${OUTSIDE}/a?b=1" data-press>Out</a><p class="tall">Text</p>
            <img alt="" src="${OUTSIDE}/a.png"><p id="end">End</p>`,
        css: 'a { display: block; height: 40px } .tall { height: 700px } p { margin: 0 } #end { height: 20px }',
        origin: ORIGIN,
    })
    await view.setContent(surfaceShell({ page, key, origin: ORIGIN }))
    const messages = () => messagesOf(told, key)
    const source = 'tinycld-html-surface'
    await expect.poll(messages).toContainEqual({ source, key, type: 'images-blocked' })
    const heightOf = () => messages().findLast(({ type }) => type === 'height')?.height ?? 0
    await expect.poll(heightOf).toBeGreaterThanOrEqual(760)

    // Before the app gives the view its height, and when the document is cut, the document scrolls in its frame
    await documentOf(view).getByText('End').scrollIntoViewIfNeeded()
    await expect(documentOf(view).getByText('End')).toBeInViewport()
    expect(await view.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0])

    // As the app does. Then the frame has the full document, with no scroll bar, and the height is at rest
    await view.setViewportSize({ width: WIDTH, height: heightOf() })
    const rest = () =>
        documentOf(view)
            .locator('html')
            .evaluate(root => [root.scrollHeight - window.innerHeight, window.innerWidth])
    await expect.poll(rest).toEqual([0, WIDTH])
    const height = heightOf()
    await press(view)
    const href = `${OUTSIDE}/a?b=1`
    await expect.poll(messages).toContainEqual({ source, key, type: 'link', href })
    expect(heightOf()).toBe(height)

    // Each one came through the shell, with the nonce of the document
    expect(messages()).toHaveLength(told.length)
    expect(told.filter(({ isTop }) => !isTop)).toEqual([])
    expect({ asked, opened }).toEqual({ asked: [], opened: [] })
    await context.close()
})

const TO_OUTSIDE = `href="${OUTSIDE}/a"`

interface Load {
    name: string
    html: string
    /** The sandbox stops it, so also a frame with no policy does not load it. */
    isOfSandbox?: boolean
}

/** Each way to load an address. No page has our script here, and none has a policy of its own: only that of the shell. */
const LOADS: Load[] = [
    { name: 'a link', html: `<a data-press ${TO_OUTSIDE}>Link</a>` },
    { name: 'a link for the same place', html: `<a data-press ${TO_OUTSIDE} target="_self">L</a>` },
    {
        name: 'a link for the full page',
        html: `<a data-press ${TO_OUTSIDE} target="_top">Link</a>`,
        isOfSandbox: true,
    },
    {
        name: 'a link for the parent',
        html: `<a data-press ${TO_OUTSIDE} target="_parent">Link</a>`,
        isOfSandbox: true,
    },
    {
        name: 'a link for a new window',
        html: `<a data-press ${TO_OUTSIDE} target="_blank">Link</a>`,
        isOfSandbox: true,
    },
    {
        name: 'a link of an SVG',
        html: `<svg data-press width="200" height="30"><a ${TO_OUTSIDE}>${RECT}</a></svg>`,
    },
    {
        name: 'a link of an SVG with the old name and a target',
        html: `<svg data-press width="200" height="30"><a target="_self" xlink:${TO_OUTSIDE}>${RECT}</a></svg>`,
    },
    {
        name: 'a link whose address comes later',
        html: `<svg data-press width="200" height="30"><a>${RECT}<animate attributeName="href"
            values="${OUTSIDE}/a;${OUTSIDE}/a" dur="1s" repeatCount="indefinite" /></a></svg>`,
    },
    {
        name: 'a copy of a link',
        html: `<svg width="0" height="0"><defs><a id="copied" ${TO_OUTSIDE}>${RECT}</a></defs></svg>
            <svg data-press width="200" height="30"><use href="#copied" /></svg>`,
    },
    {
        name: 'a link in MathML',
        html: `<math><mtext><a data-press ${TO_OUTSIDE}>Link</a></mtext></math>`,
    },
    {
        name: 'a link in a closed tree',
        html: `<div data-press><template shadowrootmode="closed">
            <a ${TO_OUTSIDE} style="display: block">Link</a></template></div>`,
    },
    {
        name: 'a form',
        html: `<form action="${OUTSIDE}/a" method="post"><button data-press>Send</button></form>`,
        isOfSandbox: true,
    },
    { name: 'a refresh', html: `<meta http-equiv="refresh" content="0;url=${OUTSIDE}/a">` },
    { name: 'a frame', html: `<iframe src="${OUTSIDE}/a"></iframe>` },
    {
        name: 'a frame in a frame',
        html: `<iframe srcdoc="<iframe src='${OUTSIDE}/a'></iframe>"></iframe>`,
    },
    { name: 'an object', html: `<object data="${OUTSIDE}/a" type="text/html"></object>` },
    { name: 'the location', html: `<script nonce="KEY">location = '${OUTSIDE}/a'</script>` },
    {
        name: 'the location of the full page',
        html: `<script nonce="KEY">try { top.location = '${OUTSIDE}/a' } catch {}</script>`,
        isOfSandbox: true,
    },
    {
        name: 'a window of a script',
        html: `<script nonce="KEY">window.open('${OUTSIDE}/a', '_self')</script>`,
    },
]

const KEY = 'a'.repeat(32)
const POLICY = /<meta http-equiv="Content-Security-Policy" content="[^"]*">/

for (const { name, html, isOfSandbox = false } of LOADS) {
    test(`the frame loads no address by ${name}`, async ({ browser, server }) => {
        const css = '<style>[data-press] { display: block; width: 200px; height: 30px }</style>'
        const page = `<!doctype html>${css}<p>Text</p>${html.replace('KEY', KEY)}`
        const shell = surfaceShell({ page, key: KEY, origin: ORIGIN })
        const attempt = async (text: string, isLoadExpected: boolean) => {
            const { context, view, asked, opened } = await openView(browser, server)
            await view.setContent(text)
            if (html.includes('data-press')) await press(view)
            if (isLoadExpected) await expect.poll(() => asked.length).toBeGreaterThan(0)
            // For no load there is no state to wait for. A load that nothing stops comes at once
            else await view.waitForTimeout(500)
            const top = view.url()
            await context.close()
            return { asked: asked.length > 0, opened: opened.length > 0, top }
        }
        const stopped = { asked: false, opened: false, top: 'about:blank' }
        expect(await attempt(shell, false)).toEqual(stopped)
        // The control: with no policy in the shell, the same page loads the address
        const open = await attempt(shell.replace(POLICY, ''), !isOfSandbox)
        expect(open.asked).toBe(!isOfSandbox)
        expect(open.top).toBe('about:blank')
    })
}

test('a pressed link loads nothing when the script of core did not come', async ({
    browser,
    server,
}) => {
    const { context, view, asked, opened, told } = await openView(browser, server, {
        hasScript: false,
    })
    const { page, key } = surfaceDocument({
        html: `<a data-press ${TO_OUTSIDE} target="_self" style="display: block">Link</a>`,
        css: '',
        origin: ORIGIN,
    })
    await view.setContent(surfaceShell({ page, key, origin: ORIGIN }))
    await press(view)
    await view.waitForTimeout(500)
    expect({ asked, opened, told, top: view.url() }).toEqual({
        asked: [],
        opened: [],
        told: [],
        top: 'about:blank',
    })
    await context.close()
})

const HOSTILE_SCRIPT = '<script>window.top.isHostile = window.isHostile = true</script>'
const ESCAPES = [
    ['a quote', `"></iframe>${HOSTILE_SCRIPT}`],
    ['an escaped quote', `&quot;&gt;"&quot;>${HOSTILE_SCRIPT}`],
    ['the end of the page', `</iframe></body></html>${HOSTILE_SCRIPT}`],
    ['a comment', `<!-- "> -->${HOSTILE_SCRIPT}`],
    ['an open comment', '<!-- ">'],
    ['a NUL', `\0"\0>${HOSTILE_SCRIPT}`],
    ['a lone surrogate', `\ud83d">\udc00">${HOSTILE_SCRIPT}`],
    ['an attribute', `' onload='top.isHostile = true' "onload="top.isHostile = true"`],
]
for (const [name, html] of ESCAPES) {
    test(`no text of the document gets out of the frame, with ${name}`, async ({
        browser,
        server,
    }) => {
        const { context, view, asked, opened, told } = await openView(browser, server)
        const { page, key } = surfaceDocument({
            html: `<p>Text</p>${html}`,
            css: '',
            origin: ORIGIN,
        })
        await view.setContent(surfaceShell({ page, key, origin: ORIGIN }))
        await expect(documentOf(view).getByText('Text', { exact: true })).toBeVisible()
        const found = await view.evaluate(() => ({
            parts: [...document.body.childNodes].map(({ nodeName }) => nodeName),
            names: document.querySelector('iframe')?.getAttributeNames(),
            srcdoc: document.querySelector('iframe')?.srcdoc,
            isHostile: 'isHostile' in window,
        }))
        expect(found).toEqual({
            parts: ['IFRAME'],
            names: ['sandbox', 'srcdoc'],
            // The parser puts another character in the place of a NUL
            srcdoc: page.replaceAll('\0', '\ufffd'),
            isHostile: false,
        })
        const isHostile = () => 'isHostile' in window
        expect(await documentOf(view).locator('html').evaluate(isHostile)).toBe(false)
        // The script of core still works
        await expect
            .poll(() => messagesOf(told, key))
            .toContainEqual(expect.objectContaining({ type: 'height' }))
        expect({ asked, opened }).toEqual({ asked: [], opened: [] })
        await context.close()
    })
}

test('the shell takes a message only from the window of the document', async ({
    browser,
    server,
}) => {
    const { context, view, told } = await openView(browser, server)
    const say = (type: string) => `top.postMessage({ type: '${type}' }, '*')`
    // The inner frame knows the key too, so only its window tells it from the document
    const page = `<!doctype html><p>Text</p>
        <iframe srcdoc="<script nonce='${KEY}'>${say('inner')}; parent.postMessage('done', '*')</script>"></iframe>
        <script nonce="${KEY}">addEventListener('message', () => ${say('document')})</script>`
    await view.setContent(surfaceShell({ page, key: KEY, origin: ORIGIN }))
    await view.evaluate(() => window.postMessage({ type: 'shell' }, '*'))
    // The document speaks after the inner frame did
    await expect.poll(() => told.length).toBeGreaterThan(0)
    await view.waitForTimeout(500)
    expect(told).toEqual([{ text: '{"type":"document"}', isTop: true }])
    await context.close()
})
