// The start page sends the user on, and the file of the next page comes late.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, loginAs, openUserMenu, PHONE } from './helpers'
import { serverSwitch } from './server-switch'

const WIDE = { width: 1280, height: 720 }
// The page of the package that is first in the rail: the fixture `shortcutstub`, and not one of its further pages
const LANDING_FILE = /\/assets\/route-a-shortcutstub-(?!guard)[^/]+\.js$/
const LANDING_PAGE = /\/shortcutstub$/

/** Holds the file of the landing page. The first `failures` requests for it fail at once. */
async function holdLanding(page: Page, failures: number) {
    const { promise: isReleased, resolve: release } = Promise.withResolvers<void>()
    const { promise: isAsked, resolve: ask } = Promise.withResolvers<void>()
    let requests = 0
    await page.route(LANDING_FILE, async route => {
        requests += 1
        if (requests <= failures) return route.abort()
        ask()
        await isReleased
        await route.continue()
    })
    return { isAsked, release }
}

/** Signs in, and gives the app at its start page, which waits for the file of the landing page. */
// the address is the subject: the start page is at the root until its file comes
async function loginAtStart(page: Page, { failures = 0 } = {}) {
    const held = await holdLanding(page, failures)
    await login(page, { startAt: '/' })
    await held.isAsked
    await expect(page).toHaveURL(/\/$/)
    return held
}

/** Releases the file, and waits until the app had the time to act on it: a move that must not come has come by then. */
async function expectFileOfLanding(page: Page, release: () => void) {
    const answer = page.waitForResponse(LANDING_FILE)
    release()
    const url = (await answer).url()
    await page.evaluate(async file => {
        await import(file)
        // Longer than the steps of a move after its file, which take some frames
        for (let frame = 0; frame < 30; frame++) await new Promise(requestAnimationFrame)
    }, url)
}

const landing = (page: Page) => page.getByTestId('shortcutstub-landing')

for (const { name, size, menuOf } of [
    {
        name: 'the More drawer',
        size: PHONE,
        menuOf: (page: Page) => page.getByTestId('more-drawer'),
    },
    { name: 'the user menu', size: WIDE, menuOf: (page: Page) => page.getByRole('menu') },
]) {
    // the address is the subject: where the start page takes the user, and when
    test.describe(name, () => {
        test.use({ viewport: size })

        test('stays open while the start page sends the user on, and its Settings works', async ({
            page,
        }) => {
            const { release } = await loginAtStart(page)
            await openUserMenu(page)
            release()
            await expect(landing(page)).toBeAttached()
            await expect(page).toHaveURL(/\/shortcutstub$/)
            const menu = menuOf(page)
            await menu.getByText('Settings', { exact: true }).click()
            await expect(menu).toHaveCount(0)
            await expect(page.getByTestId('settings-index')).toBeVisible()
        })

        test('stays open while the start page sends the user on, and its Sign out works', async ({
            page,
        }) => {
            const { release } = await loginAtStart(page)
            await openUserMenu(page)
            release()
            await expect(landing(page)).toBeAttached()
            await menuOf(page).getByText('Sign out', { exact: true }).click()
            await expect(page.getByTestId('identifier')).toBeVisible()
        })

        test('signs out while the file does not come', async ({ page }) => {
            const { release } = await loginAtStart(page)
            await openUserMenu(page)
            await menuOf(page).getByText('Sign out', { exact: true }).click()
            await expect(page.getByTestId('identifier')).toBeVisible()
            await expectFileOfLanding(page, release)
            await expect(page).toHaveURL(/\/$/)
            await expect(page.getByTestId('identifier')).toBeVisible()
        })
    })
}

// the address is the subject: the start page does not take the user from the page of their choice
test.describe('on a phone', () => {
    test.use({ viewport: PHONE })

    test('the page that the user chose stays when the file of the landing page comes', async ({
        page,
    }) => {
        const { release } = await loginAtStart(page)
        await openUserMenu(page)
        await page.getByTestId('drawer-add-server').click()
        const back = page.getByTestId('connect-back')
        await expect(back).toBeVisible()
        await expectFileOfLanding(page, release)
        await expect(page).toHaveURL(/\/a\/connect$/)
        await expect(back).toBeVisible()
    })

    test('the page that the user chose keeps its text when the file loads again after a failure', async ({
        page,
    }) => {
        const { release } = await loginAtStart(page, { failures: 1 })
        await openUserMenu(page)
        await page.getByTestId('drawer-add-server').click()
        const address = page.getByTestId('server-address')
        await address.fill('cloud.example.com')
        await expectFileOfLanding(page, release)
        await expect(page).toHaveURL(/\/a\/connect$/)
        await expect(address).toHaveValue('cloud.example.com')
    })

    test('the app opens when the file fails one time', async ({ page }) => {
        const { release } = await loginAtStart(page, { failures: 1 })
        release()
        await expect(landing(page)).toBeVisible()
    })

    test('the slow page that the user chose comes, also when the file of the landing page is gone', async ({
        page,
    }) => {
        const gone = await loseLanding(page)
        // The app loads one file of the page, and then One loads the other one in its move
        const steps = [0, 1].map(() => ({
            asked: Promise.withResolvers<void>(),
            released: Promise.withResolvers<void>(),
        }))
        let requests = 0
        await page.route(CONNECT_FILE, async route => {
            const step = steps[requests]
            requests += 1
            step?.asked.resolve()
            await step?.released.promise
            await route.continue()
        })
        await login(page, { startAt: '/' })
        await openUserMenu(page)
        await page.getByTestId('drawer-add-server').click()
        await steps[0].asked.promise
        gone.answer()
        await gone.expectMoreTries()
        expect(gone.documents()).toBe(0)
        steps[0].released.resolve()
        await steps[1].asked.promise
        await gone.expectNextTry()
        expect(gone.documents()).toBe(0)
        steps[1].released.resolve()
        await expect(page.getByTestId('connect-back')).toBeVisible()
        await expect(page).toHaveURL(/\/a\/connect$/)
    })
})

const CONNECT_FILE = /\/assets\/route-a-connect[^/]*\.js$/
/** When the server answers, the app opens the page as a document about 4 seconds after the first load failed. */
const LONGER_THAN_DOCUMENT_MS = 7_000

/**
 * The file of the landing page is not on the server, as after a new version. The app gets this answer only from
 * `answer()` on, so its time to the document starts after the steps of the test. `restore` gives the file back.
 */
async function loseLanding(page: Page) {
    const { promise: isAnswering, resolve: answer } = Promise.withResolvers<void>()
    const { promise: isAsked, resolve: ask } = Promise.withResolvers<void>()
    let isLost = true
    const requests: number[] = []
    let documents = 0
    await page.route(LANDING_FILE, async route => {
        ask()
        await isAnswering
        requests.push(Date.now())
        return isLost ? route.fulfill({ status: 404 }) : route.fallback()
    })
    await page.route(LANDING_PAGE, route => {
        if (route.request().isNavigationRequest()) documents += 1
        return route.fallback()
    })
    return {
        isAsked,
        answer,
        restore: () => {
            isLost = false
        },
        documents: () => documents,
        /** Waits until the app still asks for the file at a time when it could have opened the document. */
        async expectMoreTries() {
            await expect
                .poll(() => (requests.at(-1) ?? 0) - (requests[0] ?? 0), {
                    timeout: 3 * LONGER_THAN_DOCUMENT_MS,
                })
                .toBeGreaterThan(LONGER_THAN_DOCUMENT_MS)
        },
        /** Waits until the app asked two times more, so it looked in between if it can open the document. */
        async expectNextTry() {
            const from = Date.now()
            // The tries are 1 second apart, and the files of one try come together
            await expect
                .poll(() => (requests.at(-1) ?? 0) - from, { timeout: LONGER_THAN_DOCUMENT_MS })
                .toBeGreaterThan(1_500)
        },
    }
}

test('the page opens as a document when the server answers and its file is gone', async ({
    page,
}) => {
    const gone = await loseLanding(page)
    // The new document has the files of the new version
    await page.route(LANDING_PAGE, route => {
        if (route.request().isNavigationRequest()) gone.restore()
        return route.fallback()
    })
    await login(page, { startAt: '/' })
    // The app opens the document some seconds after the first failure: the load of the new document says when
    const opened = page.waitForEvent('load')
    gone.answer()
    await opened
    await expect(landing(page)).toBeVisible()
    expect(gone.documents()).toBe(1)
})

// A member: the start page of an owner needs no access rows
test('the start page opens the app by itself when the server went away before the access of the user was read', async ({
    page,
    newMember,
}) => {
    const { email, password } = await newMember()
    await page.clock.install()
    const down = await serverSwitch(page)
    const isGone = down.startAtFrame(
        ({ t, collection }) => t === 'sub' && collection === 'core/org_pkg_access'
    )
    await loginAs(page, email, password, { startAt: '/' })
    await isGone
    // The page waits for an answer from here on, so its time runs
    await expect(page.getByRole('progressbar')).toBeVisible()
    // With no answer and no error, the page says it after 5 seconds by design
    await page.clock.fastForward(5_000)
    await expect(page.getByTestId('landing-failure')).toContainText('This page did not load.')
    // Each step puts the clock past the next try of the app, at most 30 s
    await expect(async () => {
        await page.clock.fastForward(30_000)
        await expect(page.getByTestId('connection-indicator')).toBeVisible({ timeout: 500 })
    }).toPass()
    await expect(landing(page)).toHaveCount(0)

    await down.stop()
    await expect(async () => {
        await page.clock.fastForward(30_000)
        await expect(landing(page)).toBeVisible({ timeout: 500 })
    }).toPass()
    // the address is the subject: the app opens the page of the first package by itself
    await expect(page).toHaveURL(LANDING_PAGE)
})

test('the app stays and says that it has no connection while the server does not answer, and then opens', async ({
    page,
}) => {
    // The app waits longer between its tries at each failure, and the test does not
    await page.clock.install()
    const down = await serverSwitch(page)
    const gone = await loseLanding(page)
    await login(page, { startAt: '/' })
    // The start page asks for the file only when it knows the access of the user
    await gone.isAsked
    await down.start()
    gone.answer()
    await gone.expectMoreTries()
    expect(gone.documents()).toBe(0)
    await expect(page.getByTestId('connection-indicator')).toBeVisible()
    await expect(page.getByRole('progressbar')).toBeVisible()

    gone.restore()
    await down.stop()
    // Each step puts the clock past the next try of the app, at most 30 s
    await expect(async () => {
        await page.clock.fastForward(30_000)
        await expect(landing(page)).toBeVisible({ timeout: 500 })
    }).toPass()
    expect(gone.documents()).toBe(0)
})
