import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, type TestServer, test } from './harness/test'
import {
    login,
    openSettings,
    openUserMenu,
    PHONE,
    signInWith,
    TEST_USER_EMAIL,
    TEST_USER_PASSWORD,
} from './helpers'

interface ReportService {
    origin: string
    /** The body of each request that arrived. */
    bodies: string[]
    server: Server
}

/** A service on this machine that takes the reports, as an operator can have one. */
async function startReportService(): Promise<ReportService> {
    const bodies: string[] = []
    const server = createServer((request, response) => {
        const chunks: Buffer[] = []
        request.on('data', (chunk: Buffer) => chunks.push(chunk))
        request.on('end', () => {
            bodies.push(Buffer.concat(chunks).toString())
            response.writeHead(200, { 'access-control-allow-origin': '*' }).end('{}')
        })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    return { origin: `http://127.0.0.1:${port}`, bodies, server }
}

/** The settings as an operator gives them. A test server takes them from the environment of this process. */
async function withSettings<T>(
    settings: Record<string, string>,
    run: () => Promise<T>
): Promise<T> {
    const before = Object.keys(settings).map(name => [name, process.env[name]] as const)
    Object.assign(process.env, settings)
    try {
        return await run()
    } finally {
        for (const [name, value] of before) {
            if (value === undefined) delete process.env[name]
            else process.env[name] = value
        }
    }
}

const settingsFor = ({ origin }: ReportService) => ({
    FERROBASE_PKG_CORE_SENTRY_DSN: `${origin.replace('//', '//public@')}/7`,
    FERROBASE_PKG_CORE_ENVIRONMENT: 'e2e',
    // The policy of a page refuses each other server, so the operator names this one
    FERROBASE_HTTP_CSP: JSON.stringify({ 'connect-src': [origin] }),
})

/**
 * Makes the settings page throw while it renders. No page of the app has a known defect, so the file of the route gets
 * one here: its component throws until the page sets `isRepaired`.
 */
async function breakSettingsPage(
    page: Page,
    message = 'broken by the test, token='
): Promise<void> {
    await page.route(/\/assets\/route-a-settings-(?!package)[^/]+\.js$/, async route => {
        const response = await route.fetch()
        const source = await response.text()
        const [, component] = /([\w$]+) as default/.exec(source) ?? []
        if (component === undefined) throw new Error('the file of the route has no default export')
        const broken = `const brokenPage = props => {
            if (!globalThis.isRepaired) throw new Error(${JSON.stringify(message)})
            return ${component}(props)
        };`
        const body = broken + source.replace(`${component} as default`, 'brokenPage as default')
        await route.fulfill({ response, body })
    })
}

/**
 * Makes a part of the root layout throw while it renders, until the page sets `isRepaired`. The file of the layout holds
 * all that is around the pages, and the element with `testId` throws here.
 */
async function breakLayout(page: Page, testId: string): Promise<void> {
    await page.route(/\/assets\/route-layout-[^/]+\.js$/, async route => {
        const response = await route.fetch()
        const source = await response.text()
        const item = new RegExp(`testID:([\`'"])${testId}\\1`)
        if (!item.test(source)) throw new Error(`the file of the layout has no item ${testId}`)
        const broken = `testID:(() => {
            if (!globalThis.isRepaired) throw new Error('broken frame, fb_rt_secret')
            return '${testId}'
        })()`
        await route.fulfill({ response, body: source.replace(item, () => broken) })
    })
}

/** The rail is of the wide layout. */
const breakFrame = (page: Page) => breakLayout(page, 'nav-home')

const setRepaired = (page: Page, isRepaired: boolean) =>
    page.evaluate(value => Object.assign(globalThis, { isRepaired: value }), isRepaired)

// The one address of core with params. Its page shows both of them, also when no package has the screen.
const DEEP = '/a/settings/widgets/colors?tab=two'

async function expectDeepPage(page: Page): Promise<void> {
    await expect(page.getByText('There is no settings screen "widgets/colors".')).toBeVisible()
    const { pathname, search } = new URL(page.url())
    expect(pathname + search).toBe(DEEP)
}

async function openBrokenSettings(page: Page, startAt: string): Promise<void> {
    await breakSettingsPage(page)
    await login(page, { startAt })
    await page.getByTestId('nav-settings').click()
}

test.describe('a page that throws', () => {
    test('shows the error in its place, and works again after a retry', async ({ page }) => {
        await openBrokenSettings(page, '/')
        await expect(page.getByTestId('error-boundary')).toBeVisible()
        const stack = page.getByTestId('error-boundary-stack')
        await expect(stack).toContainText('broken by the test')
        const background = await stack.evaluate(box => getComputedStyle(box).backgroundColor)
        await expect(stack.getByText('broken by the test')).not.toHaveCSS('color', background)
        // The frame stays, so the user can go to another page
        await expect(page.getByTestId('nav-home')).toBeVisible()

        await page.evaluate(() => Object.assign(globalThis, { isRepaired: true }))
        await page.getByTestId('error-boundary-retry').click()
        await expect(page.getByTestId('settings-index')).toBeVisible()
        await expect(page.getByTestId('error-boundary')).toHaveCount(0)
    })

    // A render cannot get a file that is gone from the server, so another try would fail again
    test('for a file that did not load, the button loads the page again', async ({ page }) => {
        let documents = 0
        page.on('request', request => {
            if (request.resourceType() === 'document') documents += 1
        })
        await breakSettingsPage(page, 'Failed to fetch dynamically imported module: /assets/a.js')
        await login(page)
        await page.getByTestId('nav-settings').click()
        // One does it the first time, and not again in the next ten seconds
        await expect.poll(() => documents).toBe(2)
        await expect(page.getByTestId('error-boundary')).toBeVisible()
        await expect(page.getByTestId('error-boundary-retry')).toHaveText('Reload')
        await page.getByTestId('error-boundary-retry').click()
        await expect.poll(() => documents).toBe(3)
    })
})

test.describe('a frame that throws', () => {
    test('gives the page of a link with its params after a retry', async ({ page }) => {
        await breakFrame(page)
        await page.goto(DEEP)
        await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
        await expect(page.getByTestId('error-boundary')).toBeVisible()
        await setRepaired(page, true)
        await page.getByTestId('error-boundary-retry').click()
        await expect(page.getByTestId('nav-home')).toBeVisible()
        await expectDeepPage(page)
    })

    test('gives the page of a browser "back" after a retry', async ({ page }) => {
        await breakFrame(page)
        // Only the More drawer has a link to the page of the servers, and the phone does not draw the rail
        await page.setViewportSize(PHONE)
        await login(page, { startAt: DEEP })
        await expectDeepPage(page)
        await openUserMenu(page)
        await page.getByTestId('drawer-add-server').click()
        await expect(page.getByTestId('connect-back')).toBeVisible()
        await page.setViewportSize({ width: 1280, height: 720 })

        await page.goBack()
        await expect(page.getByTestId('error-boundary')).toBeVisible()
        // Another page that opens shows with no press on the button: this one is outside the frame, so it does not throw
        await page.goForward()
        await expect(page.getByTestId('connect-back')).toBeVisible()
        await expect(page.getByTestId('error-boundary')).toHaveCount(0)

        await page.goBack()
        await expect(page.getByTestId('error-boundary')).toBeVisible()
        await setRepaired(page, true)
        await page.getByTestId('error-boundary-retry').click()
        await expect(page.getByTestId('nav-home')).toBeVisible()
        await expectDeepPage(page)
    })

    test('keeps the page when only the connection notice throws', async ({ page, context }) => {
        await breakLayout(page, 'connection-indicator')
        await login(page, { startAt: DEEP })
        await context.setOffline(true)
        await expect(page.getByTestId('overlay-error')).toBeVisible()
        await expect(page.getByTestId('error-boundary')).toHaveCount(0)
        await expect(page.getByTestId('nav-home')).toBeVisible()
        await expectDeepPage(page)

        await setRepaired(page, true)
        await page.getByTestId('overlay-error-retry').click()
        await expect(page.getByTestId('overlay-error')).toHaveCount(0)
        await expect(page.getByTestId('connection-indicator')).toBeVisible()
    })
})

test.describe('the error reports', () => {
    let service: ReportService
    let server: TestServer

    test.beforeEach(async ({ startSecondServer }) => {
        service = await startReportService()
        server = await withSettings(settingsFor(service), () => startSecondServer())
    })

    test.afterEach(() => {
        service.server.closeAllConnections()
        service.server.close()
    })

    test('go to the service of the operator', async ({ page }) => {
        await openBrokenSettings(page, server.url)
        await expect(page.getByTestId('error-boundary')).toBeVisible()
        const report = () => service.bodies.find(body => body.includes('broken by the test'))
        await expect.poll(report).toBeDefined()
        expect(report()).toContain('"environment":"e2e"')
        expect(report()).toContain('"context":"core.error-boundary"')
        // The files of the stack, which the scrub must not take away
        expect(report()).toMatch(/"filename":"[^"]+\/route-a-settings-/)
        expect(report()).toMatch(/"release":"tinycld@[^"]+"/)
    })

    // An error outside the pages: no route file has a boundary there
    test('get one report when the frame throws, and the app works again after a retry', async ({
        page,
    }) => {
        await breakFrame(page)
        await page.goto(server.url)
        await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
        await expect(page.getByTestId('error-boundary')).toBeVisible()
        await expect(page.getByTestId('error-boundary-stack')).toContainText('broken frame')
        await expect(page.getByTestId('error-boundary-stack')).not.toContainText('secret')
        const reports = () =>
            service.bodies.filter(
                body => body.includes('"exception"') && body.includes('broken frame')
            )
        await expect.poll(reports).toHaveLength(1)
        expect(reports()[0]).toContain('"context":"core.error-boundary"')
        expect(reports()[0]).not.toContain('secret')

        await page.evaluate(() => Object.assign(globalThis, { isRepaired: true }))
        await page.getByTestId('error-boundary-retry').click()
        await openSettings(page)
        await expect(page.getByTestId('error-boundary')).toHaveCount(0)
        expect(reports()).toHaveLength(1)
    })
})

test('with no service, the app loads no library and sends nothing', async ({ page, baseURL }) => {
    const others: string[] = []
    const scripts: Promise<string>[] = []
    const answered = page.waitForResponse(/\/api\/core\/public-config$/)
    page.on('request', request => {
        if (!request.url().startsWith(baseURL ?? '')) others.push(request.url())
    })
    page.on('response', response => {
        if (response.url().endsWith('.js')) scripts.push(response.text())
    })
    await page.goto('/')
    expect(await (await answered).json()).toEqual({
        product: 'tinycld',
        sentryDsn: null,
        environment: 'production',
    })
    await signInWith(page, TEST_USER_EMAIL, TEST_USER_PASSWORD)
    await openSettings(page)
    expect(others).toEqual([])
    const loaded = await Promise.all(scripts)
    expect(loaded.length).toBeGreaterThan(0)
    expect(loaded.filter(text => text.includes('sentry.javascript'))).toEqual([])
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('a page that throws leaves the tab bar', async ({ page }) => {
        await breakSettingsPage(page)
        await login(page)
        await page.getByTestId('nav-more').click()
        await page.getByTestId('more-drawer').getByText('Settings', { exact: true }).click()
        await expect(page.getByTestId('error-boundary')).toBeVisible()
        await expect(page.getByTestId('error-boundary-retry')).toBeInViewport()
        await expect(page.getByTestId('nav-more')).toBeVisible()
    })
})
