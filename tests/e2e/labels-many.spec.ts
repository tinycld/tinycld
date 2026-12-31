// The list of the labels holds only the rows on the screen. The 300 shared labels come from the seed `test-many-labels`,
// which no other spec has: each page of the worker's server would show them. The dialog with the same list is on the page
// of the fixture package `automationstub`, because core itself puts labels on no record.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { deletesIn, watchSaves } from './held-writes'
import { login, navigateToPackage, openSettingsItem, PHONE } from './helpers'

test.use({ seedEnv: 'test-many-labels' })

const WIDE = { width: 1280, height: 800 }

const rows = (page: Page) => page.getByTestId(/^label-row-/)
const row = (page: Page, name: string) => page.getByTestId(`label-row-${name}`)
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const nameInput = (page: Page) => page.getByRole('textbox', { name: 'Name' })

async function openLabels(page: Page) {
    await openSettingsItem(page, 'Labels')
    await expect(row(page, 'Label 001')).toBeVisible()
}

/** Scrolls with the wheel over the list, as a person does. */
async function scrollTo(page: Page, target: Locator, step = 5_000) {
    await rows(page).first().hover()
    await expect(async () => {
        await page.mouse.wheel(0, step)
        await expect(target).toBeInViewport({ ratio: 1, timeout: 200 })
    }).toPass()
}

async function boxOf(locator: Locator) {
    const box = await locator.boundingBox()
    if (box === null) throw new Error('not on the screen')
    return box
}

/**
 * The height of all rows: a row outside the screen is not in the page. It finds the row and reads in one task of the
 * page: the list takes a row away while it draws again, and a row that is gone has no box around it.
 */
const heightOfRows = (page: Page) =>
    rows(page).evaluateAll(([element]) => {
        // No row is there yet: a poll then reads again
        if (element === undefined) return 0
        let box = element.parentElement
        while (box !== null && box.scrollHeight <= box.clientHeight + 1_000) {
            box = box.parentElement
        }
        if (box === null) throw new Error('the list does not scroll')
        return box.scrollHeight
    })

/** The height to compare with a later one. It waits for a row: a height of 0 would prove nothing. */
async function heightNow(page: Page) {
    let height = 0
    await expect.poll(async () => (height = await heightOfRows(page))).toBeGreaterThan(0)
    return height
}

async function addShared(page: Page, name: string) {
    await button(page, 'New label').click()
    await nameInput(page).fill(name)
    await page.getByRole('switch', { name: 'For everybody' }).click()
    await button(page, 'Save').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
}

const savesOfPages = new WeakMap<Page, string[]>()

/** `watchSaves` must start before the page loads the app. */
async function signIn(page: Page) {
    savesOfPages.set(page, watchSaves(page))
    await login(page)
}

async function deleteLabel(page: Page, name: string) {
    const saves = savesOfPages.get(page)
    if (saves === undefined) throw new Error('the page did not sign in with `signIn`')
    const before = deletesIn(saves)
    await button(page, `Delete label ${name}`).click()
    await button(page, 'Delete').click()
    await expect(row(page, name)).toHaveCount(0)
    // The row goes before the server has the delete, and the end of the page would drop it
    await expect.poll(() => deletesIn(saves)).toBeGreaterThan(before)
}

async function expectNewLabelShown(page: Page, name: string) {
    await expect(row(page, 'Label 300')).toHaveCount(0)
    await button(page, 'New label').click()
    await nameInput(page).fill(name)
    await nameInput(page).press('Enter')
    await expect(button(page, `Edit label ${name}`)).toBeFocused()
    await expect(row(page, name)).toBeInViewport({ ratio: 1 })
    // The other tests of this worker have the same server
    await deleteLabel(page, name)
}

// One test, so that the second screen knows which label is the last one
test('the last label can be changed and deleted, and the focus follows it', async ({ page }) => {
    await signIn(page)
    for (const { viewport, last, before } of [
        { viewport: WIDE, last: 'Label 300', before: 'Label 299' },
        { viewport: PHONE, last: 'Label 299', before: 'Label 298' },
    ]) {
        await page.setViewportSize(viewport)
        await openLabels(page)
        // The count is 0 until the list has drawn
        await expect(rows(page).first()).toBeVisible()
        expect(await rows(page).count()).toBeLessThan(60)

        await scrollTo(page, row(page, last))
        await button(page, `Edit label ${last}`).click()
        await nameInput(page).press('Escape')
        await expect(button(page, `Edit label ${last}`)).toBeFocused()

        // The new name moves the row to the start of the list, which is not in the page now
        await button(page, `Edit label ${last}`).click()
        const first = `A ${last}`
        await nameInput(page).fill(first)
        await nameInput(page).press('Enter')
        await expect(button(page, `Edit label ${first}`)).toBeFocused()
        await expect(row(page, first)).toBeInViewport({ ratio: 1 })

        await button(page, `Edit label ${first}`).click()
        await nameInput(page).fill(last)
        await nameInput(page).press('Enter')
        await expect(button(page, `Edit label ${last}`)).toBeFocused()
        await expect(row(page, last)).toBeInViewport({ ratio: 1 })

        await deleteLabel(page, last)
        await expect(button(page, `Delete label ${before}`)).toBeFocused()
        await expect(row(page, before)).toBeInViewport({ ratio: 1 })
    }
})

for (const { size, viewport } of [
    { size: 'a wide screen', viewport: WIDE },
    { size: 'a phone', viewport: PHONE },
]) {
    test.describe(`on ${size}`, () => {
        test.use({ viewport })

        // Each name sorts to the end of the list, which is not in the page when the dialog closes
        test('a new label shows, with the focus on its button', async ({ page }) => {
            await signIn(page)
            await openLabels(page)
            await button(page, 'New label').click()
            await nameInput(page).press('Escape')
            await expect(button(page, 'New label')).toBeFocused()
            await expectNewLabelShown(page, `Zebra ${size}`)
        })

        test('a new label shows in the dialog of a package too', async ({ page }) => {
            await signIn(page)
            await navigateToPackage(page, 'automationstub')
            await button(page, 'Manage labels').click()
            await expect(row(page, 'Label 001')).toBeVisible()
            await expectNewLabelShown(page, `Zoo ${size}`)
        })

        test('the dialog of a package shows the list, no higher than the screen', async ({
            page,
        }) => {
            await signIn(page)
            await navigateToPackage(page, 'automationstub')
            await button(page, 'Manage labels').click()
            const dialog = page.getByRole('dialog', { name: 'Labels' })
            await expect(row(page, 'Label 001')).toBeInViewport({ ratio: 1 })
            await expect(dialog).toBeInViewport({ ratio: 1 })
            expect((await boxOf(dialog)).height).toBeGreaterThan(viewport.height / 2)
            expect(await rows(page).count()).toBeLessThan(60)
            await scrollTo(page, row(page, 'Label 298'))
            await button(page, 'Edit label Label 298').click()
            await expect(nameInput(page)).toHaveValue('Label 298')
            await nameInput(page).press('Escape')
            await expect(button(page, 'Edit label Label 298')).toBeFocused()
        })
    })
}

/**
 * Makes a label whose row does not come yet. The server sends the row before the answer to the save. Here it comes later,
 * as after a lost connection: when the test calls the result.
 */
async function makeWithLateRow(page: Page, name: string) {
    const held: (() => void)[] = []
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        server.onMessage(message => {
            const send = () => socket.send(message)
            if (String(message).includes(`"name":"${name}"`)) held.push(send)
            else send()
        })
    })
    await signIn(page)
    await openLabels(page)
    await button(page, 'New label').click()
    await nameInput(page).fill(name)
    await nameInput(page).press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(button(page, 'New label')).toBeFocused()
    expect(held.length).toBeGreaterThan(0)
    return () => {
        for (const send of held.splice(0)) send()
    }
}

test('a new label shows also when its row comes after the end of the dialog', async ({ page }) => {
    const sendRow = await makeWithLateRow(page, 'Zulu')
    sendRow()
    await expect(button(page, 'Edit label Zulu')).toBeFocused()
    await expect(row(page, 'Zulu')).toBeInViewport({ ratio: 1 })
    // The other tests of this worker have the same server
    await deleteLabel(page, 'Zulu')
})

test('the late row of a new label leaves the focus where the person moved it', async ({ page }) => {
    const sendRow = await makeWithLateRow(page, 'Yankee')
    await page.keyboard.press('Tab')
    const chosen = button(page, 'Edit label Label 001')
    await expect(chosen).toBeFocused()
    const height = await heightNow(page)
    sendRow()
    await expect.poll(() => heightOfRows(page)).toBeGreaterThan(height)
    // The scroll to a row and its focus take some frames
    await page.evaluate(async () => {
        for (let frame = 0; frame < 30; frame++) await new Promise(requestAnimationFrame)
    })
    await expect(chosen).toBeFocused()
    await expect(row(page, 'Label 001')).toBeInViewport({ ratio: 1 })

    await scrollTo(page, row(page, 'Yankee'))
    await deleteLabel(page, 'Yankee')
})

interface HeldTimers {
    isHolding: boolean
    /** The names of the timers that ended, when the list had the time to settle after that. */
    settled: Promise<string[]>
}

/**
 * From `isHolding` on, keeps the two timers with which the list ends the next scroll. They end in the middle of the scroll
 * after that, just before the list hears of it. By itself, that order comes when the second scroll is about 200 ms after
 * the first: the pause ends 200 ms after a scroll, and the momentum 100 ms after the last scroll event, which React
 * Native Web sends again after 100 ms.
 */
function holdTimersOfScroll() {
    const PAUSE = 'end of the pause'
    const MOMENTUM = 'end of the momentum'
    const held = new Map<number, { name: string; work: () => void }>()
    const heldOf = (name: string) => [...held.values()].filter(timer => timer.name === name)
    const realTimeout = window.setTimeout.bind(window)
    const realClear = window.clearTimeout.bind(window)
    let settle = (_names: string[]) => {}
    const state: HeldTimers = {
        isHolding: false,
        settled: new Promise(resolve => {
            settle = resolve
        }),
    }
    // The app has timers with the same times. A build keeps the names of properties, so the text of the function tells
    const nameOf = (work: () => void, ms?: number) => {
        const text = String(work)
        if (ms === 100 && text.includes('.lastUpdateTime')) return MOMENTUM
        // The pause of the second scroll goes on as usual
        const isPause = ms === 200 && text.includes('.delete(') && heldOf(PAUSE).length === 0
        return isPause ? PAUSE : undefined
    }
    let lastId = 0
    const setTimeout = (work: () => void, ms?: number, ...rest: unknown[]) => {
        const name = state.isHolding ? nameOf(work, ms) : undefined
        if (name === undefined) return realTimeout(work, ms, ...rest)
        // Below zero, so it is no id of the browser
        lastId -= 1
        held.set(lastId, { name, work })
        return lastId
    }
    const clearTimeout = (id?: number) => {
        if (id === undefined || !held.delete(id)) realClear(id)
    }
    const endHeld = ({ target }: Event) => {
        // The first scroll goes to the top
        if (!(target instanceof Element) || target.scrollTop < 1_000) return
        // The pause first: while it lasts, the end of the momentum does nothing
        const timers = [...heldOf(PAUSE), ...heldOf(MOMENTUM)]
        if (heldOf(PAUSE).length === 0) return
        state.isHolding = false
        held.clear()
        for (const { work } of timers) work()
        const names = timers.map(({ name }) => name)
        realTimeout(() => settle(names), 500)
    }
    document.addEventListener('scroll', endHeld, { capture: true })
    Object.assign(window, { setTimeout, clearTimeout, heldTimers: state })
}

const startHolding = (page: Page) =>
    page.evaluate(() => {
        const { heldTimers } = window as unknown as { heldTimers: HeldTimers }
        heldTimers.isHolding = true
    })

const endOfHeldTimers = (page: Page) =>
    page.evaluate(() => (window as unknown as { heldTimers: HeldTimers }).heldTimers.settled)

async function rename(page: Page, from: string, to: string) {
    await button(page, `Edit label ${from}`).click()
    await nameInput(page).fill(to)
    await nameInput(page).press('Enter')
    await expect(button(page, `Edit label ${to}`)).toBeFocused()
}

for (const { place, name, to } of [
    { place: 'middle', name: 'Label 002', to: 'Label 150 b' },
    { place: 'end', name: 'Label 003', to: 'Zone' },
]) {
    test(`two fast changes of a name: the row at the ${place} keeps the focus and stays on the screen`, async ({
        page,
    }) => {
        await page.addInitScript(holdTimersOfScroll)
        await page.setViewportSize(PHONE)
        await signIn(page)
        await openLabels(page)
        await rename(page, name, 'Label 250 b')
        await startHolding(page)
        await rename(page, 'Label 250 b', 'A label')
        await rename(page, 'A label', to)
        expect(await endOfHeldTimers(page)).toEqual(['end of the pause', 'end of the momentum'])
        await expect(row(page, to)).toBeInViewport({ ratio: 1 })
        await expect(button(page, `Edit label ${to}`)).toBeFocused()
        // The other tests of this worker have the same server
        await rename(page, to, name)
    })
}

test('Tab goes through the rows in their order, also those that were not in the page', async ({
    page,
}) => {
    await signIn(page)
    await openLabels(page)
    await button(page, 'New label').focus()
    await expect(row(page, 'Label 060')).toHaveCount(0)
    for (let index = 1; index <= 60; index++) {
        const name = `Label ${String(index).padStart(3, '0')}`
        await page.keyboard.press('Tab')
        await expect(button(page, `Edit label ${name}`)).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(button(page, `Delete label ${name}`)).toBeFocused()
    }
})

test('a label that comes in above does not move the rows on the screen', async ({
    page,
    browser,
    server,
}) => {
    await signIn(page)
    await openLabels(page)
    const context = await browser.newContext({ baseURL: server.url })
    const other = await context.newPage()
    await signIn(other)
    await openLabels(other)

    // At the top, the new row shows, and the button above the rows stays
    await addShared(other, 'A first')
    await expect(row(page, 'A first')).toBeInViewport({ ratio: 1 })
    await expect(button(page, 'New label')).toBeInViewport({ ratio: 1 })

    const watched = row(page, 'Label 060')
    await scrollTo(page, watched, 300)
    const [{ y }, height] = [await boxOf(watched), await heightNow(page)]
    await addShared(other, 'A second')
    await expect.poll(() => heightOfRows(page)).toBeGreaterThan(height)
    await expect.poll(async () => Math.abs((await boxOf(watched)).y - y)).toBeLessThan(2)

    // The next test of this worker has the same server
    await deleteLabel(other, 'A first')
    await deleteLabel(other, 'A second')
    await context.close()
})
