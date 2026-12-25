// The access of a person to an app, in the frame: the app goes from the bars, and its address says why. The changes come to
// the open page of the person. `use-pkg-access.test.ts` has each role and level, and `org-pkgaccess.test.ts` the writes
// that the server refuses.
import type { Browser, Page } from '@playwright/test'
import type { NewMember } from './harness/accounts'
import { expect, test } from './harness/test'
import { watchSaves } from './held-writes'
import { findMember, login, loginAs, openMembers, PHONE } from './helpers'

const landing = (page: Page) => page.getByTestId('shortcutstub-landing')
const entry = (page: Page) => page.getByTestId('nav-shortcutstub')
const denied = (page: Page) => page.getByTestId('pkg-access-denied')
const level = (page: Page, name: string) => page.getByTestId(`package-access-shortcutstub-${name}`)

/** Notes each part of the app that was in the page for a moment, from its load on. */
async function watchForApp(page: Page) {
    await page.addInitScript(() => {
        const parts = '[data-testid="shortcutstub-landing"], [data-testid="nav-shortcutstub"]'
        new MutationObserver(() => {
            if (document.querySelector(parts)) Object.assign(window, { hadApp: true })
        }).observe(document, { subtree: true, childList: true })
    })
}

/** A browser of its own for the person, at the address of the app. */
async function openApp(browser: Browser, { email, password }: NewMember, isPhone: boolean) {
    const context = await browser.newContext(isPhone ? { viewport: PHONE } : {})
    const page = await context.newPage()
    await watchForApp(page)
    await loginAs(page, email, password, { startAt: '/shortcutstub' })
    return { page, close: () => context.close() }
}

/** The owner chooses levels for the person in the drawer of Settings → Members. */
async function manage(page: Page, email: string) {
    const saves = watchSaves(page)
    await login(page)
    await openMembers(page)
    await (await findMember(page, email)).click()
    await expect(level(page, 'default')).toBeChecked()
    let count = 0
    return async (name: string) => {
        await level(page, name).click()
        count += 1
        // The radio shows the new level before the server has it
        await expect.poll(() => saves).toHaveLength(count)
    }
}

async function expectClosed(page: Page) {
    await expect(denied(page)).toContainText('You do not have access to Shortcut Stub.')
    await expect(landing(page)).toHaveCount(0)
    await expect(entry(page)).toHaveCount(0)
}

async function expectOpen(page: Page, isPhone: boolean) {
    await expect(landing(page)).toBeVisible()
    await expect(denied(page)).toHaveCount(0)
    // The one app of a guest has a place in the tab bar. A member has more apps than the bar holds.
    if (!isPhone) await expect(entry(page)).toBeVisible()
}

const markLoad = (page: Page) => page.evaluate(() => Object.assign(window, { isSameLoad: true }))
const isSameLoad = (page: Page) => page.evaluate(() => 'isSameLoad' in window)

for (const { layout, isPhone } of [
    { layout: 'wide', isPhone: false },
    { layout: 'phone', isPhone: true },
]) {
    test(`a guest gets an app only when the owner gives access, ${layout}`, async ({
        page,
        browser,
        newMember,
    }) => {
        const account = await newMember('guest')
        const person = await openApp(browser, account, isPhone)
        await expectClosed(person.page)
        expect(await person.page.evaluate(() => 'hadApp' in window)).toBe(false)
        await markLoad(person.page)

        const choose = await manage(page, account.email)
        await choose('full')
        await expectOpen(person.page, isPhone)
        await expect(entry(person.page)).toBeVisible()

        await choose('default')
        await expectClosed(person.page)
        expect(await isSameLoad(person.page)).toBe(true)
        await person.close()
    })
}

test('the start page says that the access did not load, and another try opens the app', async ({
    page,
    newMember,
}) => {
    const { email, password } = await newMember()
    let isRefused = true
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            const isAccess = frame.t === 'sub' && frame.collection === 'core/org_pkg_access'
            if (!isRefused || !isAccess) {
                server.send(message)
                return
            }
            // In place of the server: no rule of it refuses this read
            socket.send(
                JSON.stringify({ t: 'error', id: frame.id, code: 'forbidden', message: 'no' })
            )
        })
    })
    const failure = page.getByTestId('landing-failure')
    await loginAs(page, email, password, { startAt: '/', landed: failure })
    await expect(failure).toContainText('This page did not load.')
    await expect(entry(page)).toHaveCount(0)
    await markLoad(page)

    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(entry(page)).toBeVisible()
    await expect(failure).toHaveCount(0)
    await expect(page.locator('[data-testid^="pkg-active-"]')).toBeVisible()
    expect(await isSameLoad(page)).toBe(true)
})

test('an app goes from the open page of a member with no access, and comes back', async ({
    page,
    browser,
    newMember,
}) => {
    const account = await newMember()
    const person = await openApp(browser, account, false)
    await expectOpen(person.page, false)
    await markLoad(person.page)

    const choose = await manage(page, account.email)
    await choose('none')
    await expectClosed(person.page)

    await choose('default')
    await expectOpen(person.page, false)
    expect(await isSameLoad(person.page)).toBe(true)
    await person.close()
})
