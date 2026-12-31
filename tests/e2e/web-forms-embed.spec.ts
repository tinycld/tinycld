/**
 * The page of a form in a frame of another website, with the embed code of the Publish tab, and what a visitor gets of it:
 * no session, and a limit for their network.
 *
 * The other website is at `localhost`, which is another site than the `127.0.0.1` of the server, and `page.route` answers
 * for it.
 */
import type { Page } from '@playwright/test'
import { nextAddress } from './harness/accounts'
import { expect, test } from './harness/test'
import {
    answerOfSubmit,
    buildAndPublish,
    CONFIRMATION,
    otherSite,
    postSubmissions,
    sendAndWait,
    visitAnonymously,
    visitorErrors,
} from './public-form-helpers'

const ALLOWED = 'http://localhost:4999/'
const NOT_LISTED = 'http://localhost:4998/'

/** Opens a page of another website that has the embed code, and writes the event of a send into its title. */
async function openHostPage(site: Page, address: string, embedCode: string): Promise<void> {
    const listen = `<script>document.querySelector('iframe').addEventListener('tinycld:form-submitted',
        event => { document.title = 'sent ' + event.detail.form })</script>`
    await site.route(address, route =>
        route.fulfill({ contentType: 'text/html', body: `<!doctype html>${embedCode}${listen}` })
    )
    // full load: the first load of a page of another website
    await site.goto(address)
}

async function embedCodeOf(editor: Page): Promise<string> {
    return (await editor.getByTestId('web-form-embed-code').textContent()) ?? ''
}

test('an allowed site frames the form, sizes it and hears the submission', async ({
    page,
    browser,
}) => {
    await buildAndPublish(page, 'Embed', { domains: ALLOWED })
    const site = await otherSite(browser, ALLOWED)
    await openHostPage(site, ALLOWED, await embedCodeOf(page))

    const frame = site.locator('iframe[data-tinycld-form]')
    const form = site.frameLocator('iframe[data-tinycld-form]')
    const name = form.getByLabel('Name', { exact: true })
    await expect(name).toBeVisible()
    const heightOf = async () => (await frame.boundingBox())?.height ?? 0
    // A frame with no height of its own is 150 px high
    await expect.poll(heightOf).toBeGreaterThan(150)
    const withForm = await heightOf()

    await name.fill('Ada')
    const answer = answerOfSubmit(site)
    await form.getByTestId('form-wizard-next').click()
    await answer
    await expect(form.getByText(CONFIRMATION)).toBeVisible()
    // The event names the form
    await expect(site).toHaveTitle(/^sent embed_/)
    await expect.poll(heightOf).toBeLessThan(withForm)
})

test('a site not on the list cannot frame the form', async ({ page, browser }) => {
    await buildAndPublish(page, 'Closed', { domains: ALLOWED })
    const site = await otherSite(browser, NOT_LISTED)
    const refusals: string[] = []
    site.on('console', message => {
        if (message.text().includes('frame-ancestors')) refusals.push(message.text())
    })
    await openHostPage(site, NOT_LISTED, await embedCodeOf(page))

    await expect.poll(() => refusals.length).toBeGreaterThan(0)
    const form = site.frameLocator('iframe[data-tinycld-form]')
    await expect(form.getByLabel('Name', { exact: true })).toHaveCount(0)
})

/** What the page asks the server, and the headers that would say who asks. */
function watchRequests(page: Page) {
    const api: string[] = []
    const signed: string[] = []
    const sockets: string[] = []
    page.on('websocket', socket => sockets.push(socket.url()))
    page.on('request', async request => {
        const { pathname } = new URL(request.url())
        if (!pathname.startsWith('/api/')) return
        api.push(pathname)
        const headers = await request.allHeaders()
        if (headers.authorization !== undefined || headers.cookie !== undefined) {
            signed.push(pathname)
        }
    })
    return { api, signed, sockets }
}

// The public URL can change after a list is saved, and a frame of a same-site page gets the cookie of a signed-in person
test('with a signed-in session the page asks nothing as that person, and shows the same', async ({
    page,
    browser,
}) => {
    const url = await buildAndPublish(page, 'Signed')
    const shownOn = async (visitor: Page) => {
        const requests = watchRequests(visitor)
        // full load: the first load of a public page in a new tab
        await visitor.goto(url)
        await expect(visitor.getByLabel('Name', { exact: true })).toBeVisible()
        const text = await visitor.getByTestId('web-form').innerText()
        await visitor.getByLabel('Name', { exact: true }).fill('Ada')
        await sendAndWait(visitor)
        await expect(visitor.getByText(CONFIRMATION)).toBeVisible()
        return { text, ...requests }
    }

    // The browser of the owner holds the session that the frame of a same-site page would have
    expect(await page.context().cookies()).not.toEqual([])
    const anonymous = await shownOn(await (await browser.newContext()).newPage())
    const member = await shownOn(await page.context().newPage())

    expect(member.text).toBe(anonymous.text)
    expect(member.api).toEqual(anonymous.api)
    // The public routes of the form, and the public settings of the server, which need no user
    const isPublic = (path: string) =>
        path.startsWith('/api/core/forms/public/') || path === '/api/core/public-config'
    expect(member.api.filter(path => !isPublic(path))).toEqual([])
    expect(member.signed).toEqual([])
    expect(member.sockets).toEqual([])
})

test('a visitor over the limit of their network reads when to try again, and keeps the answers', async ({
    page,
    browser,
}) => {
    const url = await buildAndPublish(page, 'Limit')
    const address = nextAddress()
    await postSubmissions(url, 5, () => ({ name: 'Before' }), address)
    const visitor = await visitAnonymously(browser, url)
    await visitor.context().setExtraHTTPHeaders({ 'X-Forwarded-For': address })
    const name = visitor.getByLabel('Name', { exact: true })
    await name.fill('Ada')
    // Send from the field, which the lock of the form during a send takes the focus from
    const answer = answerOfSubmit(visitor)
    await name.press('Enter')
    await answer

    await expect(visitor.getByTestId('form-error-summary')).toContainText(
        'Too many submissions from your network. Try again in 10 minutes.'
    )
    await expect(name).toHaveValue('Ada')
    await expect(name).toBeFocused()
    // The browser logs the refused request, and the page logs nothing else
    expect(visitorErrors(visitor).filter(text => !text.includes('429'))).toEqual([])
})
