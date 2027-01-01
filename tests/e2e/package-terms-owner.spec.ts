// The owner decides on the terms of a package: at the start of the app, in Settings → App terms, and at the address of the
// package. The Apps step of the setup is in `setup-steps.spec.ts`. In this environment nobody decided yet. An acceptance
// is final, so a test that decides has a server of its own.
// The gate is only in the client: the server refuses nothing because of terms, and no test here says that it does.
import type { Locator, Page, Route } from '@playwright/test'
import { expect, test } from './harness/test'
import { holdFile } from './held-files'
import { holdWrites, watchSaves } from './held-writes'
import {
    clickSidebarItem,
    layoutSizeOf,
    login,
    navigateToPackage,
    openSettings,
    openUserMenu,
    PHONE,
    packageScreen,
    settingsLink,
    signInAsCollaborator,
} from './helpers'
import {
    openTermsList,
    recordTestIds,
    STUB_PARTS,
    searchField,
    searchRows,
    stubChip,
    stubLanding,
    stubNav,
    stubState,
    stubTerms,
    TERMS_STUB,
    termsDialog,
    termsList,
    termsReview,
    termsWaiting,
} from './package-terms-helpers'
import { serverSwitch } from './server-switch'

test.use({ seedEnv: 'test-terms' })

const LAYOUTS = [
    { layout: 'in a wide window', options: {}, isPhone: false },
    { layout: 'on a phone', options: { viewport: PHONE }, isPhone: true },
]

const input = (page: Page) => page.getByTestId('termsstub-input')
const agreeInDialog = (page: Page) => termsDialog(page).getByTestId('pkg-terms-dialog-agree')
const closeDialog = (page: Page) => termsDialog(page).getByTestId('pkg-terms-dialog-close')

/** A new load at the start of the app. */
// full load: the app asks for the terms one time for each load
async function startAgain(page: Page, url = '') {
    await page.goto(`${url}/`)
    await expect(page.getByTestId(/^pkg-active-|^settings-package-terms$/).first()).toBeVisible()
}

/** Accepts the terms in the list, and waits for the server. */
async function acceptInList(page: Page) {
    await stubTerms(page).click()
    await agreeInDialog(page).click()
    await expect(stubState(page)).toHaveText('Accepted')
    await expect(termsDialog(page)).toHaveCount(0)
}

for (const { layout, options, isPhone } of LAYOUTS) {
    test.describe(layout, () => {
        test.use(options)

        test('the first start asks the owner, who agrees, and the package opens', async ({
            page,
            startSecondServer,
        }) => {
            const { url } = await startSecondServer()
            await login(page, { startAt: `${url}/`, landed: termsList(page) })
            await expect(stubState(page)).toHaveText('Not accepted')
            await expect(stubNav(page)).toHaveCount(0)

            await stubTerms(page).click()
            const text = termsDialog(page).getByTestId('pkg-terms-body')
            await expect(text).toContainText(`Version ${TERMS_STUB.version}`)
            await expect(text).toContainText(TERMS_STUB.sentence)
            await agreeInDialog(page).click()
            await expect(stubState(page)).toHaveText('Accepted')
            await navigateToPackage(page, TERMS_STUB.name, { waitFor: stubLanding(page) })
            await expect(termsReview(page)).toHaveCount(0)

            await startAgain(page, url)
            await expect(packageScreen(page, 'shortcutstub')).toBeVisible()
        })

        test('a declined package stays closed and does not ask again, and the owner can agree at its address', async ({
            page,
            startSecondServer,
        }) => {
            const { url } = await startSecondServer()
            const saves = watchSaves(page)
            const review = termsReview(page)
            await login(page, { startAt: `${url}${TERMS_STUB.path}`, landed: review })
            await expect(review.getByTestId('pkg-terms-declined')).toHaveCount(0)
            await review.getByTestId('pkg-terms-decline').click()
            await expect(stubState(page)).toHaveText('Declined')
            await expect.poll(() => saves).toHaveLength(1)

            await startAgain(page, url)
            await expect(packageScreen(page, 'shortcutstub')).toBeVisible()
            if (isPhone) await openUserMenu(page)
            await expect(stubNav(page)).toHaveCount(0)

            // full load: the owner types the address, the app has no link to a declined package
            await page.goto(`${url}${TERMS_STUB.path}`)
            await expect(review.getByTestId('pkg-terms-declined')).toBeVisible()
            await expect(review.getByTestId('pkg-terms-decline')).toHaveCount(0)
            await review.getByTestId('pkg-terms-agree').click()
            await expect(stubLanding(page)).toBeVisible()
            await expect(review).toHaveCount(0)
            if (isPhone) await openUserMenu(page)
            await expect(stubNav(page)).toBeVisible()
        })

        test('the dialog gives the focus back to its row', async ({ page, startSecondServer }) => {
            const { url } = await startSecondServer()
            await login(page, { startAt: `${url}/`, landed: termsList(page) })
            await stubTerms(page).click()
            await closeDialog(page).click()
            await expect(termsDialog(page)).toHaveCount(0)
            await expect(stubTerms(page)).toBeFocused()

            await stubTerms(page).press('Enter')
            await expect(agreeInDialog(page)).toBeVisible()
            await page.keyboard.press('Escape')
            await expect(termsDialog(page)).toHaveCount(0)
            await expect(stubTerms(page)).toBeFocused()

            await acceptInList(page)
            await expect(stubTerms(page)).toBeFocused()
        })
    })
}

test('the owner accepts in the settings, and each part of the package shows', async ({
    page,
    startSecondServer,
}) => {
    const { url } = await startSecondServer()
    await login(page, { startAt: `${url}/a/automationstub` })
    const slotItem = page.getByTestId('termsstub-slot-item')
    await expect(page.getByTestId('package-sidebar-mounted')).toBeVisible()
    await expect(slotItem).toHaveCount(0)
    await openSettings(page)
    await expect(page.getByTestId(TERMS_STUB.settingsLink)).toHaveCount(0)
    await openTermsList(page)
    await acceptInList(page)

    // Accepted terms are there to read, and there is no more to decide
    await stubTerms(page).click()
    await expect(termsDialog(page).getByTestId('pkg-terms-body')).toContainText(TERMS_STUB.sentence)
    await expect(closeDialog(page)).toHaveText('Close')
    await expect(agreeInDialog(page)).toHaveCount(0)
    await expect(termsDialog(page).getByTestId('pkg-terms-dialog-decline')).toHaveCount(0)
    await closeDialog(page).click()

    await openSettings(page)
    await page.getByTestId(TERMS_STUB.settingsLink).click()
    await expect(page.getByTestId('termsstub-settings-panel')).toBeVisible()
    await page.getByTestId('nav-help').click()
    await page.getByPlaceholder('Search help topics').fill(TERMS_STUB.helpTopic)
    await expect(page.getByRole('link', { name: TERMS_STUB.helpTopic })).toBeVisible()
    await navigateToPackage(page, 'automationstub', { waitFor: slotItem })
    await page.keyboard.press('/')
    await expect(searchField(page)).toBeFocused()
    await page.keyboard.type(`${TERMS_STUB.name}: stub`)
    await expect(stubChip(page)).toBeVisible()
    await expect(searchRows(page)).toHaveText([/Terms stub row/])
    await page.keyboard.press('Escape')
    await expect(searchField(page)).toHaveCount(0)

    await navigateToPackage(page, TERMS_STUB.name, { waitFor: stubLanding(page) })
    await clickSidebarItem(page, 'Terms stub sidebar')
    await input(page).fill('abc')
    await expect(input(page)).toHaveValue('abc')
    // A page that mounts only when its state is known keeps the focus of its field
    await page.reload()
    await expect(input(page)).toBeFocused()
})

test('the start asks one time for each load, and does not interrupt a link', async ({ page }) => {
    await login(page, { startAt: '/a/notestub' })
    await expect(page.getByTestId('notestub-landing')).toBeVisible()
    await expect(termsList(page)).toHaveCount(0)

    await page.getByTestId('nav-home').click()
    await expect(termsList(page)).toBeVisible()
    await page.getByTestId('nav-home').click()
    await expect(packageScreen(page, 'shortcutstub')).toBeVisible()

    await startAgain(page)
    await expect(termsList(page)).toBeVisible()

    // "Not now" on the page of the package is an answer too
    // full load: a link to the package is one more load
    await page.goto(TERMS_STUB.path)
    await termsReview(page).getByTestId('pkg-terms-later').click()
    await expect(packageScreen(page, 'shortcutstub')).toBeVisible()
})

test('only the owner has the list of the terms', async ({ page }) => {
    await login(page)
    await openSettings(page)
    await expect(settingsLink(page, 'App terms')).toBeVisible()

    const member = await signInAsCollaborator(page)
    await openSettings(member.page)
    await expect(settingsLink(member.page, 'Rules')).toBeVisible()
    await expect(settingsLink(member.page, 'App terms')).toHaveCount(0)
    // full load: the member types the address, the app has no link to it
    await member.page.goto('/a/settings/package-terms')
    await expect(member.page.getByText('Only the owner can change this.')).toBeVisible()
    await expect(termsList(member.page)).toHaveCount(0)
    await member.close()
})

test('the open page of a member opens when the owner agrees, with no new load', async ({
    page,
    startSecondServer,
}) => {
    const { url } = await startSecondServer()
    await login(page, { startAt: `${url}/`, landed: termsList(page) })
    const member = await signInAsCollaborator(page, { startAt: `${url}${TERMS_STUB.path}` })
    await expect(termsWaiting(member.page)).toBeVisible()
    await member.page.evaluate(() => Object.assign(window, { isSameLoad: true }))

    await acceptInList(page)
    await expect(stubLanding(member.page)).toBeVisible()
    await expect(termsWaiting(member.page)).toHaveCount(0)
    await expect(stubNav(member.page)).toBeVisible()
    expect(await member.page.evaluate(() => 'isSameLoad' in window)).toBe(true)
    await member.close()
})

test('without the file of the terms the package stays closed, and "Try again" gets it', async ({
    page,
    startSecondServer,
}) => {
    const { url } = await startSecondServer()
    await login(page, { startAt: `${url}/`, landed: termsList(page) })
    await acceptInList(page)

    // The build gives no name to the file, so the text of the terms tells which one it is
    const file = '**/assets/chunk-*.js'
    let refused = 0
    await page.route(file, async (route: Route) => {
        const response = await route.fetch()
        const body = await response.text()
        if (!body.includes(TERMS_STUB.sentence)) return route.fulfill({ response, body })
        refused += 1
        return route.abort()
    })
    const seenTestIds = await recordTestIds(page)
    // The app waits between its tries for the file, and the test does not
    await page.clock.install()
    // full load: the file of the terms comes with a load
    await page.goto(`${url}${TERMS_STUB.path}`)
    await expect.poll(() => refused).toBeGreaterThan(0)
    const failure = page.getByTestId('app-failure')
    await expect(async () => {
        await page.clock.fastForward(5_000)
        await expect(failure).toBeVisible({ timeout: 100 })
    }).toPass()
    await expect(page.getByTestId('nav-shortcutstub')).toBeVisible()
    await expect(stubNav(page)).toHaveCount(0)
    expect((await seenTestIds()).filter(id => STUB_PARTS.includes(id))).toEqual([])

    await page.unroute(file)
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(stubLanding(page)).toBeVisible()
    await expect(stubNav(page)).toBeVisible()
})

test('without the server the owner cannot agree and reads why, and can when it is back', async ({
    page,
    startSecondServer,
}) => {
    const { url } = await startSecondServer()
    const down = await serverSwitch(page)
    // The app waits longer between its tries at each failure, and the test does not
    await page.clock.install()
    await login(page, { startAt: `${url}/`, landed: termsList(page) })
    await stubTerms(page).click()
    await expect(agreeInDialog(page)).toBeEnabled()
    const reason = termsDialog(page).getByText(/changes can't be saved right now/)
    await expect(reason).toHaveCount(0)
    await down.start()
    // Each step puts the clock past the next try of the app, at most 30 s
    await expect(async () => {
        await page.clock.fastForward(30_000)
        await expect(agreeInDialog(page)).toBeDisabled({ timeout: 500 })
    }).toPass()
    // One time, although the dialog has two buttons that need the server
    await expect(reason).toHaveCount(1)
    await expect(reason).toBeVisible()
    await down.stop()
    await expect(async () => {
        await page.clock.fastForward(30_000)
        await expect(agreeInDialog(page)).toBeEnabled({ timeout: 500 })
    }).toPass()
    await agreeInDialog(page).click()
    await expect(stubState(page)).toHaveText('Accepted')
})

test('a page that the owner opens during a decline stays', async ({ page, startSecondServer }) => {
    const { url } = await startSecondServer()
    const writes = await holdWrites(page)
    const file = await holdFile(page, /a_help_\d+_preload\.js/)
    await login(page, { startAt: `${url}${TERMS_STUB.path}`, landed: termsReview(page) })
    writes.start()
    await termsReview(page).getByTestId('pkg-terms-decline').click()
    await writes.arrived()
    await page.getByTestId('nav-help').click()
    await file.arrived
    writes.stop()
    await writes.accept()
    await expect(termsReview(page).getByTestId('pkg-terms-declined')).toBeVisible()
    await file.release()
    await expect(page.getByTestId('help-topics')).toBeVisible()
})

test('a decline that ends behind another app does not move the owner', async ({
    page,
    startSecondServer,
}) => {
    const { url } = await startSecondServer()
    const saves = watchSaves(page)
    const writes = await holdWrites(page)
    await login(page, { startAt: `${url}${TERMS_STUB.path}`, landed: termsReview(page) })
    writes.start()
    await termsReview(page).getByTestId('pkg-terms-decline').click()
    await writes.arrived()
    await navigateToPackage(page, 'notestub')
    writes.stop()
    await writes.accept()
    await expect.poll(() => saves).toHaveLength(1)
    // A move of the app would come in this load of the next page at the latest
    await openTermsList(page)
    await expect(stubState(page)).toHaveText('Declined')
    await page.goBack()
    // the address is the subject: the decline left the history as it was
    await expect(page).toHaveURL(`${url}/a/settings`)
    await page.goBack()
    await expect(packageScreen(page, 'notestub')).toBeVisible()
})

test('a refused acceptance leaves the package closed, and a second press sends nothing', async ({
    page,
}) => {
    const writes = await holdWrites(page)
    await login(page, { startAt: TERMS_STUB.path, landed: termsReview(page) })
    const agree = page.getByTestId('pkg-terms-agree')
    writes.start()
    await agree.click()
    await writes.arrived()
    // The second press of an owner who sees no result yet. With no `force`, Playwright waits until the button is enabled.
    await agree.click({ force: true })
    await expect(agree).toBeDisabled()
    await expect(stubLanding(page)).toHaveCount(0)
    await writes.refuse('rule_denied')
    await expect(page.getByTestId('toast-card')).toContainText(
        'Only the owner can accept or decline the terms of an app.'
    )
    await expect(agree).toBeEnabled()
    expect(writes.count()).toBe(1)
    await expect(stubNav(page)).toHaveCount(0)
})

/** An app of an old build sends an old version. No screen of this build can, so the version changes on the way. */
const sendOldVersion = (page: Page) =>
    page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            const isDecision = frame.t === 'write' && String(message).includes('terms_version')
            if (isDecision) frame.ops[0].row.terms_version = '0'
            server.send(isDecision ? JSON.stringify(frame) : message)
        })
    })

/** Agrees to an old version, which the server refuses. Gives the button of the notice. */
async function agreeToOldVersion(page: Page) {
    await sendOldVersion(page)
    await login(page, { startAt: TERMS_STUB.path, landed: termsReview(page) })
    await page.getByTestId('pkg-terms-agree').click()
    const notice = page.getByTestId('toast-card')
    await expect(notice).toContainText('This app is not up to date')
    await expect(notice).toContainText('The terms of this app changed.')
    await expect(termsReview(page)).toBeVisible()
    await expect(stubNav(page)).toHaveCount(0)
    return notice.getByRole('button', { name: 'Load again', exact: true })
}

async function loadAgainWith(page: Page, loadAgain: Locator) {
    const loaded = page.waitForEvent('load')
    await loadAgain.click()
    await loaded
    await expect(termsReview(page)).toBeVisible()
}

test('the server refuses another version of the terms, and the owner reads what to do', async ({
    page,
}) => {
    await loadAgainWith(page, await agreeToOldVersion(page))
})

// No other spec shows the action of a notice, so its size for a finger is tested here too
test.describe('with a finger', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('the notice about another version has a button that is large enough', async ({ page }) => {
        const loadAgain = await agreeToOldVersion(page)
        const size = await layoutSizeOf(loadAgain)
        expect(size.width).toBeGreaterThanOrEqual(44)
        expect(size.height).toBeGreaterThanOrEqual(44)
        await loadAgainWith(page, loadAgain)
    })
})
