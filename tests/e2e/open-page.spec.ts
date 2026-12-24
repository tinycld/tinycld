// A press of a link while the files of another page are on their way: the last move of the user wins (`openPage`).
import type { Page, Route } from '@playwright/test'
import { expect, test } from './harness/test'
import {
    login,
    navigateToPackage,
    openSettings,
    PHONE,
    packageScreen,
    settingsLink,
} from './helpers'

const RULES_FILE = /route-a-settings-rules-/
const MEMBERS_FILE = /route-a-settings-members-/
const HELP_FILE = /route-a-help-(?!package|layout)/

const settings = (page: Page) => page.getByTestId('settings-index')
const members = (page: Page) => page.getByTestId('members-invite')
const help = (page: Page) => page.getByTestId('help-topics')

/** Waits until the page used the file: a press that waits for it had the time to move the user. */
async function useFile(page: Page, address: string) {
    await page.evaluate(async file => {
        // The same module as the one of the press, so it ends together with it. A file that is gone gives an error.
        await import(file).catch(() => {})
        for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame)
        // React draws in tasks, and the browser is idle only after them
        await new Promise(done => requestIdleCallback(done))
    }, address)
}

/**
 * Holds the first request for `file`. `answer` ends it. `release` also waits until the page used it, so the page must not
 * load another document.
 */
async function holdFile(page: Page, file: RegExp, end = (route: Route) => route.continue()) {
    const arrived = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    // Not with `times`: the end of the last such route lets go of each request that another one holds
    let isFirst = true
    await page.route(file, async route => {
        if (!isFirst) return route.continue()
        isFirst = false
        arrived.resolve()
        await released.promise
        await end(route)
    })
    const answer = async () => {
        await arrived.promise
        const response = page.waitForResponse(file)
        released.resolve()
        return (await response).url()
    }
    const release = async () => useFile(page, await answer())
    return { arrived: arrived.promise, isAsked: () => !isFirst, answer, release }
}

const isGone = (route: Route) => route.fulfill({ status: 404, body: '' })

declare global {
    interface Window {
        movesOfPage?: string[]
    }
}

/** From now on, notes each entry that the page adds to the history. A new document has no notes. */
async function noteMoves(page: Page) {
    await page.evaluate(() => {
        const moves: string[] = []
        window.movesOfPage = moves
        const push = history.pushState.bind(history)
        history.pushState = (state, title, url) => {
            moves.push(String(url))
            push(state, title, url)
        }
    })
    return () => page.evaluate(() => window.movesOfPage)
}

// The press of "Settings" also loads the files of the pages below it, and the index is on the screen in that time
for (const [name, file] of [
    ['a page below the index', RULES_FILE],
    ['the preload file of the index', /a_settings_\d+_preload\.js/],
    ['the loader file of the index', /a_settings_\d+_vxrn_loader\.js/],
    ['the style file of the index', /a_settings_\d+_preload_css\.js/],
] as const) {
    test(`the newer press wins when the older one ends last: ${name}`, async ({ page }) => {
        const held = await holdFile(page, file)
        await login(page, { startAt: '/a/help', landed: help(page) })
        const moves = await noteMoves(page)
        await page.getByTestId('nav-settings').click()
        await held.arrived
        await page.getByTestId('nav-shortcutstub').click()
        await expect(packageScreen(page, 'shortcutstub')).toBeVisible()
        await held.release()
        await expect(packageScreen(page, 'shortcutstub')).toBeVisible()
        await expect(page).toHaveURL(/\/shortcutstub$/)
        // One move, so the title and the open layers change one time
        expect(await moves()).toEqual(['/shortcutstub'])
    })
}

// As a CI run showed it: a move to the index waits for the files of all pages below it, so it ended after the next move
test('a press of the open page starts no move, and the next press wins', async ({ page }) => {
    const held = await holdFile(page, RULES_FILE)
    await login(page, { landed: settings(page) })
    const moves = await noteMoves(page)
    await page.getByTestId('nav-settings').click()
    await settingsLink(page, 'Profile').click()
    const profile = page.getByTestId('profile-name')
    await expect(profile).toBeVisible()
    // A move to the open page asks for the file at the press. With no such move, nothing is held.
    if (held.isAsked()) await held.release()
    await expect(profile).toBeVisible()
    expect(await moves()).toEqual(['/a/settings/profile'])
})

test('the older press does nothing while the newer one waits', async ({ page }) => {
    const older = await holdFile(page, HELP_FILE)
    const newer = await holdFile(page, MEMBERS_FILE)
    await login(page, { landed: settings(page) })
    const moves = await noteMoves(page)
    await page.getByTestId('nav-help').click()
    await older.arrived
    await settingsLink(page, 'Members').click()
    await newer.arrived
    await older.release()
    await expect(settings(page)).toBeVisible()
    await newer.release()
    await expect(members(page)).toBeVisible()
    expect(await moves()).toEqual(['/a/settings/members'])
})

test('a press of the open page ends the press before it', async ({ page }) => {
    const held = await holdFile(page, RULES_FILE)
    await login(page, { startAt: '/a/help', landed: help(page) })
    const moves = await noteMoves(page)
    await page.getByTestId('nav-settings').click()
    await held.arrived
    await page.getByTestId('nav-help').click()
    await held.release()
    await expect(help(page)).toBeVisible()
    expect(await moves()).toEqual([])
})

test('Back ends the press before it', async ({ page }) => {
    const held = await holdFile(page, MEMBERS_FILE)
    await login(page, { startAt: '/a/help', landed: help(page) })
    await navigateToPackage(page, 'shortcutstub')
    // The index of the settings waits for the files of all its pages
    await page.getByTestId('nav-settings').click()
    await held.arrived
    await page.goBack()
    await expect(help(page)).toBeVisible()
    await held.release()
    await expect(help(page)).toBeVisible()
    await expect(page).toHaveURL(/\/a\/help$/)
})

for (const isHeld of [true, false]) {
    test(`two fast presses of one link give one entry, ${isHeld ? 'before' : 'after'} its file comes`, async ({
        page,
    }) => {
        await login(page, { landed: settings(page) })
        if (!isHeld) {
            await page.getByTestId('nav-help').click()
            await expect(help(page)).toBeVisible()
            await openSettings(page)
        }
        const moves = await noteMoves(page)
        const held = isHeld ? await holdFile(page, HELP_FILE) : null
        await page.getByTestId('nav-help').dblclick()
        await held?.release()
        await expect(help(page)).toBeVisible()
        expect(await moves()).toEqual(['/a/help'])
        await page.goBack()
        await expect(settings(page)).toBeVisible()
    })
}

test('a page whose file is gone opens as a document', async ({ page }) => {
    const held = await holdFile(page, HELP_FILE, isGone)
    await login(page, { landed: settings(page) })
    await noteMoves(page)
    await page.getByTestId('nav-help').click()
    await held.answer()
    await page.waitForFunction(() => window.movesOfPage === undefined)
    await expect(help(page)).toBeVisible()
    await expect(page).toHaveURL(/\/a\/help$/)
})

test('a file that is gone opens no document after a newer press', async ({ page }) => {
    const held = await holdFile(page, HELP_FILE, isGone)
    await login(page, { landed: settings(page) })
    const moves = await noteMoves(page)
    await page.getByTestId('nav-help').click()
    await held.arrived
    await navigateToPackage(page, 'shortcutstub')
    await held.release()
    await expect(packageScreen(page, 'shortcutstub')).toBeVisible()
    expect(await moves()).toEqual(['/shortcutstub'])
})

test('the guard of a draft asks after the file came', async ({ page }) => {
    const held = await holdFile(page, HELP_FILE)
    await login(page)
    await navigateToPackage(page, 'shortcutstub')
    await page.getByTestId('stub-open-guard').click()
    await page.getByTestId('stub-guard-open-editor').click()
    const draft = page.getByTestId('stub-guard-input')
    await draft.fill('unsaved draft')
    const discard = page.getByTestId('stub-leave-discard')

    await page.getByTestId('nav-help').click()
    await held.release()
    await expect(discard).toBeVisible()
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
    await expect(discard).toHaveCount(0)
    await expect(draft).toHaveValue('unsaved draft')

    // The same link asks again, and then goes
    await page.getByTestId('nav-help').click()
    await discard.click()
    await expect(help(page)).toBeVisible()
})

test('a press wins against a document that loads again', async ({ page }) => {
    await login(page, { landed: settings(page) })
    await noteMoves(page)
    await page.getByTestId('nav-help').evaluate((link: HTMLElement) => {
        // In the page itself: a press of Playwright waits for the end of the load
        addEventListener('beforeunload', () => setTimeout(() => link.click()), { once: true })
        setTimeout(() => location.reload())
    })
    await page.waitForFunction(() => window.movesOfPage === undefined)
    await expect(help(page)).toBeVisible()
    await expect(page).toHaveURL(/\/a\/help$/)
})

// A download looks like a document on its way, so the next press opens its page as a document
test('a press after a download in the same tab does not lose a draft', async ({ page }) => {
    await page.route('**/report-of-a-test.csv', route =>
        route.fulfill({
            headers: { 'Content-Disposition': 'attachment; filename="report.csv"' },
            contentType: 'text/csv',
            body: 'a,b',
        })
    )
    const questions: string[] = []
    page.on('dialog', async dialog => {
        questions.push(dialog.type())
        await dialog.dismiss()
    })
    await login(page)
    await navigateToPackage(page, 'shortcutstub')
    await page.getByTestId('stub-open-guard').click()
    await page.getByTestId('stub-guard-open-editor').click()
    const draft = page.getByTestId('stub-guard-input')
    await expect(draft).toBeVisible()
    const moves = await noteMoves(page)

    const download = page.waitForEvent('download')
    await page.evaluate(() => location.assign('/report-of-a-test.csv'))
    await download
    await draft.fill('unsaved draft')
    await page.getByTestId('nav-help').click()
    await expect.poll(() => questions).toEqual(['beforeunload'])
    await expect(draft).toHaveValue('unsaved draft')
    // The same document: a new one has no notes
    expect(await moves()).toEqual([])

    // The user stayed, so no document is on its way, and the app itself asks
    await page.getByTestId('nav-help').click()
    await page.getByTestId('stub-leave-discard').click()
    await expect(help(page)).toBeVisible()
    expect(await moves()).toEqual(['/a/help'])
    expect(questions).toEqual(['beforeunload'])
})

// The phone has other links: the rows of the drawer and the tabs
test('on a phone, the newer press wins too', async ({ page }) => {
    await page.setViewportSize(PHONE)
    const held = await holdFile(page, HELP_FILE)
    await login(page, { landed: settings(page) })
    await page.getByTestId('nav-more').click()
    await page.getByTestId('more-drawer').getByTestId('nav-help').click()
    await held.arrived
    await expect(page.getByTestId('more-drawer')).toHaveCount(0)
    await navigateToPackage(page, 'shortcutstub')
    await held.release()
    await expect(packageScreen(page, 'shortcutstub')).toBeVisible()
    await expect(page).toHaveURL(/\/shortcutstub$/)
})
