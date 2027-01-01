// The public page of a share link, with the fixture package `sharestub`. The visitor has no session, so all that the page
// shows comes from the link. The server has its tests in `packages/core/server/sharing/`.
import type { Download, Page, Request } from '@playwright/test'
import { expect, test } from './harness/test'
import { layoutSizeOf, login, navigateToPackage, PHONE, signInAsCollaborator } from './helpers'
import { drawPicture } from './pictures'

const STUB = 'sharestub'
const DOWNLOAD_LIMIT = 2

// The limit of the operator for each link. A spec reaches it with a few presses
test.use({ serverEnv: { FERROBASE_PKG_CORE_SHARE_DOWNLOADS_PER_LINK: String(DOWNLOAD_LIMIT) } })

interface SharedFile {
    name: string
    mimeType: string
    buffer: Buffer
}

/** The owner makes a link to the file, on their own page. It gives the path of the public page. */
async function shareFile(owner: Page, file: SharedFile): Promise<string> {
    await owner.getByLabel('File to share').setInputFiles(file)
    const link = owner.getByTestId('sharestub-link')
    await expect(link).toHaveText(/^\/p\/sharestub\/share\/[A-Za-z0-9]{64}$/)
    return (await link.textContent()) ?? ''
}

/** A browser of its own that nobody signed in with. */
async function openAsNobody(page: Page) {
    const browser = page.context().browser()
    if (browser === null) throw new Error('the page has no browser that can open a second context')
    const context = await browser.newContext()
    return { page: await context.newPage(), close: () => context.close() }
}

/** The page of the owner, and the one of a visitor who opens the link of the file. */
async function openShare(page: Page, file: SharedFile, viewport?: typeof PHONE) {
    await login(page)
    await navigateToPackage(page, STUB)
    const path = await shareFile(page, file)
    const { page: visitor, close } = await openAsNobody(page)
    if (viewport) await visitor.setViewportSize(viewport)
    const requests: Request[] = []
    visitor.on('request', request => requests.push(request))
    return { visitor, path, token: path.split('/').at(-1) ?? '', requests, close }
}

const text = (name: string, content: string): SharedFile => ({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(content),
})

const heading = (page: Page, name: string) => page.getByRole('heading', { name, level: 1 })
const downloadButton = (page: Page, name: string) =>
    page.getByRole('button', { name: `Download ${name}`, exact: true })
const pathsOf = (requests: Request[]) => requests.map(request => new URL(request.url()).pathname)

/** A request with the access of the link only. The question who the visitor is goes as the signed-in user. */
const isOfLink = (request: Request) => {
    const { pathname } = new URL(request.url())
    return pathname.startsWith('/api/sharestub/') && !pathname.endsWith('/share/visitor')
}

/** The page reads the link again when the visitor comes back to its tab, but not a moment after the last read. */
async function comeBackUntil(page: Page, isDone: () => Promise<void>): Promise<void> {
    await expect(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
        await isDone()
    }).toPass()
}

// full load: the visitor opens a share link, which is a public page
test('shows a picture to a person who cannot read the record, and puts no lasting secret in an address', async ({
    page,
}) => {
    const picture = await drawPicture(page, { width: 80, height: 60 })
    const { visitor, path, token, requests, close } = await openShare(page, picture)
    const document = await visitor.goto(path)
    await expect(heading(visitor, picture.name)).toBeVisible()
    await expect(visitor.getByText('Shared from Harbor Dental')).toBeVisible()
    await expect(visitor).toHaveTitle(new RegExp(picture.name))
    const image = visitor.locator('img[src*="fileToken="]')
    await expect
        .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBe(80)

    // The address of the page has the token of the link, so no request may tell it to another address
    expect(document?.headers()['referrer-policy']).toBe('no-referrer')
    const api = requests.filter(request => request.url().includes('/api/'))
    const opened = await api.find(request => request.url().endsWith('/share/open'))?.response()
    if (!opened) throw new Error('the page opened no session')
    const { sessionToken } = await opened.json()
    expect(sessionToken).toMatch(/^fb1\./)
    for (const request of api) {
        expect(request.url()).not.toContain(token)
        expect(request.url()).not.toContain(sessionToken)
        // Chromium can report the absent header as an empty one
        expect(request.headers().referer ?? '').toBe('')
    }
    const shared = api.filter(request => isOfLink(request))
    for (const request of shared) expect(request.headers().authorization).toBeUndefined()

    // A view is no download
    await page.getByRole('button', { name: 'Count the downloads' }).click()
    await expect(page.getByTestId('sharestub-downloads')).toHaveText('Downloads: 0')
    await close()
})

// full load: the visitor opens a share link, a public page
test('a download has the name of the file, counts one time, and stops at the limit of the link', async ({
    page,
}) => {
    const file = text('notes.txt', 'the shared words')
    const { visitor, path, close } = await openShare(page, file)
    await visitor.goto(path)
    await expect(visitor.getByText('the shared words')).toBeVisible()
    const button = downloadButton(visitor, 'notes.txt')
    // The browser starts it in a new tab, which closes by itself
    const names: string[] = []
    const keepName = (download: Download) => names.push(download.suggestedFilename())
    visitor.on('download', keepName)
    visitor.context().on('page', tab => tab.on('download', keepName))
    // As many as `DOWNLOAD_LIMIT`
    for (const expected of [['notes.txt'], ['notes.txt', 'notes.txt']]) {
        await button.click()
        await expect.poll(() => names).toEqual(expected)
        await expect(button).toBeEnabled()
    }
    await button.click()
    await expect(visitor.getByText('This link has reached its download limit.')).toBeVisible()
    await expect(visitor.getByText('the shared words')).toBeVisible()
    await page.getByRole('button', { name: 'Count the downloads' }).click()
    await expect(page.getByTestId('sharestub-downloads')).toHaveText('Downloads: 2')
    await close()
})

// full load: the visitor opens a share link, and then visits it again
for (const [change, title] of [
    ['Close the link', 'Link not available'],
    ['End the link', 'Link not available'],
    ['Delete the file', 'Link not found'],
]) {
    test(`"${change}" takes the open file off the screen, and a new visit asks one time`, async ({
        page,
    }) => {
        const file = text('plan.txt', 'the shared words')
        const { visitor, path, requests, close } = await openShare(page, file)
        await visitor.goto(path)
        await expect(visitor.getByText('the shared words')).toBeVisible()

        const changed = page.waitForResponse(response => response.url().endsWith('/change'))
        await page.getByRole('button', { name: change }).click()
        expect((await changed).status()).toBe(200)
        await comeBackUntil(visitor, () =>
            expect(heading(visitor, title)).toBeVisible({ timeout: 500 })
        )
        await expect(visitor.getByText('the shared words')).toHaveCount(0)
        await expect(heading(visitor, 'plan.txt')).toHaveCount(0)

        requests.length = 0
        await visitor.goto(path)
        await expect(heading(visitor, title)).toBeVisible()
        const asked = pathsOf(requests.filter(isOfLink))
        expect(asked).toEqual(['/api/sharestub/share/open'])
        await close()
    })
}

/** A new tab of the browser of `page`, which loads the address of the link as a whole document. */
async function openInNewTab(page: Page, path: string) {
    const tab = await page.context().newPage()
    const requests: Request[] = []
    tab.on('request', request => requests.push(request))
    // full load: a person opens a share link in a new tab
    await tab.goto(path)
    return { tab, requests }
}

// full load: the three visitors open a share link, a public page
test('nobody and a member with no own right get the link, and one with a right goes to the app', async ({
    page,
}) => {
    const file = text('plan.txt', 'the shared words')
    const { visitor, path, requests, close } = await openShare(page, file)
    await visitor.goto(path)
    await expect(visitor.getByText('the shared words')).toBeVisible()
    expect(pathsOf(requests)).not.toContain('/api/sharestub/share/visitor')

    const owner = await openInNewTab(page, path)
    await expect(owner.tab.getByTestId('sharestub-landing')).toBeVisible()
    expect(new URL(owner.tab.url()).pathname).toBe('/a/sharestub')
    // A member who goes to the app does not open the link
    expect(pathsOf(owner.requests)).not.toContain('/api/sharestub/share/open')

    const collaborator = await signInAsCollaborator(page)
    const answered = collaborator.page
        .context()
        .waitForEvent('response', response => response.url().endsWith('/share/visitor'))
    const other = await openInNewTab(collaborator.page, path)
    // The server was asked as the signed-in member, and did not give them the app
    expect(await (await answered).json()).toEqual({ kind: 'visitor', role: null })
    await expect(other.tab.getByText('the shared words')).toBeVisible()
    expect(new URL(other.tab.url()).pathname).toBe(path)
    await collaborator.close()
    await close()
})

// full load: a typed address of a public page
test('a token that nobody made has the page of a link that is gone', async ({ page }) => {
    for (const token of ['x'.repeat(64), 'short']) {
        await page.goto(`/p/sharestub/share/${token}`)
        await expect(heading(page, 'Link not found')).toBeVisible()
    }
})

// full load: the visitor opens a share link, a public page
test('a failure of the server is no closed link: "Try again" opens it, and an open file stays', async ({
    page,
}) => {
    const file = text('plan.txt', 'the shared words')
    const { visitor, path, close } = await openShare(page, file)
    // The test server cannot fail by itself
    const fail = (pattern: string) =>
        visitor.route(pattern, route => route.fulfill({ status: 500, json: {} }))
    await fail('**/share/open')
    await visitor.goto(path)
    await expect(heading(visitor, 'Could not open this link')).toBeVisible()
    await visitor.unroute('**/share/open')
    await visitor.getByRole('button', { name: 'Try again' }).click()
    await expect(visitor.getByText('the shared words')).toBeVisible()

    await fail('**/share/document')
    const notice = visitor.getByText('The server could not be asked if this link is still open.')
    await comeBackUntil(visitor, () => expect(notice).toBeVisible({ timeout: 500 }))
    await expect(visitor.getByText('the shared words')).toBeVisible()
    await visitor.unroute('**/share/document')
    await visitor.getByRole('button', { name: 'Try again' }).click()
    await expect(notice).toHaveCount(0)
    await expect(visitor.getByText('the shared words')).toBeVisible()
    await close()
})

/** One second of a moving picture, from the recorder of the browser. */
async function recordVideo(page: Page): Promise<SharedFile> {
    const base64 = await page.evaluate(async () => {
        const canvas = document.createElement('canvas')
        Object.assign(canvas, { width: 64, height: 64 })
        const context = canvas.getContext('2d')
        if (context === null) throw new Error('no canvas')
        const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: 'video/webm' })
        const parts: Blob[] = []
        recorder.ondataavailable = ({ data }) => parts.push(data)
        const ended = new Promise(resolve => {
            recorder.onstop = resolve
        })
        recorder.start()
        // One picture for each frame of the screen: the recorder takes what is drawn
        for (let frame = 0; frame < 60; frame++) {
            context.fillStyle = `hsl(${frame * 6} 100% 50%)`
            context.fillRect(0, 0, 64, 64)
            await new Promise(requestAnimationFrame)
        }
        recorder.stop()
        await ended
        const bytes = new Uint8Array(await new Blob(parts).arrayBuffer())
        return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    })
    return { name: 'clip.webm', mimeType: 'video/webm', buffer: Buffer.from(base64, 'base64') }
}

// full load: the visitor opens a share link, a public page
test('plays a video that comes with no ranges', async ({ page }) => {
    const { visitor, path, close } = await openShare(page, await recordVideo(page))
    await visitor.goto(path)
    const video = visitor.locator('video')
    await video.evaluate((element: HTMLVideoElement) => {
        element.muted = true
        return element.play()
    })
    await expect
        .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
        .toBeGreaterThan(0.2)
    await close()
})

// full load: the visitor opens a share link, a public page
test('a video that the browser cannot play has "Download", after one new address', async ({
    page,
}) => {
    const broken = { name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('no video') }
    const { visitor, path, requests, close } = await openShare(page, broken)
    await visitor.goto(path)
    await expect(visitor.getByText('Could not show this file.')).toBeVisible()
    await expect(visitor.getByRole('button', { name: 'Download', exact: true })).toBeVisible()
    const files = requests.filter(request => request.url().includes('/share/file?'))
    expect(new Set(files.map(request => request.url())).size).toBe(2)
    expect(pathsOf(requests).filter(name => name.endsWith('/share/document'))).toHaveLength(2)
    await close()
})

// full load: the visitor opens a share link, a public page
test('on a phone, a long name leaves place for the download, and nothing goes past the side', async ({
    page,
}) => {
    const name = `${'a very long name of a document '.repeat(5)}.txt`
    const file = text(name, 'the shared words')
    const { visitor, path, close } = await openShare(page, file, PHONE)
    await visitor.goto(path)
    await expect(visitor.getByText('the shared words')).toBeVisible()
    const button = downloadButton(visitor, name)
    expect((await layoutSizeOf(button)).height).toBeGreaterThanOrEqual(44)
    await expect(button).toBeInViewport({ ratio: 1 })
    const width = await visitor.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(PHONE.width)
    await close()
})
