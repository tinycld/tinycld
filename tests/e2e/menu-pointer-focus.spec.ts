// A menu with a search field, whose options come after it opens, keeps the focus in the field, also when the pointer rests
// where the larger menu goes.
//
// The menu is the picker of a record: "Label" of the action "Apply label" in the rule builder. The page of the settings
// that makes the labels must not be the one with the menu, because a page keeps the rows that it has for some time.
//
// The place of the button made the defect. It is so low that the empty menu opens above it. When the options came, the
// larger menu was at its old top for one frame, so it covered the button and the pointer. The option below the pointer
// took the focus out of the search field.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { loginAs, openSettingsItem } from './helpers'

// With this height, the button at the end of the body of the builder has less room below it than the empty menu needs
const VIEWPORT = { width: 1280, height: 600 }

const button = (page: Page, name: string | RegExp) =>
    page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name })

async function boxOf(target: Locator) {
    const box = await target.boundingBox()
    if (box === null) throw new Error('not on the screen')
    return box
}

/** Keeps what the server sends, from `start` to `release`. Call it before the page loads the app. */
async function holdAnswers(page: Page) {
    const held: (() => void)[] = []
    let isHolding = false
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        server.onMessage(message => {
            if (isHolding) held.push(() => socket.send(message))
            else socket.send(message)
        })
    })
    return {
        start: () => {
            isHolding = true
        },
        release: () => {
            isHolding = false
            for (const send of held.splice(0)) send()
        },
    }
}

async function createLabels(page: Page, names: string[]) {
    await openSettingsItem(page, 'Labels')
    for (const name of names) {
        await button(page, 'New label').click()
        const input = page.getByRole('textbox', { name: 'Name' })
        await expect(input).toBeFocused()
        await input.fill(name)
        await input.press('Enter')
        await expect(page.getByTestId(`label-row-${name}`)).toBeVisible()
        await expect(page.getByRole('dialog')).toHaveCount(0)
    }
}

test('the options come below a pointer that rests, and the search field keeps the focus; a pointer that moves focuses an option', async ({
    page,
    browser,
    browserName,
    newMember,
}) => {
    test.skip(
        browserName !== 'chromium',
        'Only the DevTools protocol of Chrome makes the CPU slow (Emulation.setCPUThrottlingRate)'
    )
    // A member does not get the trigger "A user joins"
    const { email, password } = await newMember('admin')
    const names = ['Focus 1', 'Focus 2', 'Focus 3']
    const other = await browser.newContext()
    const labelsPage = await other.newPage()
    await loginAs(labelsPage, email, password)
    await createLabels(labelsPage, names)
    await other.close()

    const answers = await holdAnswers(page)
    await loginAs(page, email, password)
    await openSettingsItem(page, 'Rules')
    await page.getByTestId('rule-new').click()
    await button(page, /^Trigger: /).click()
    await page.getByTestId('trigger-option-core:user-added').click()
    await button(page, 'add action').click()
    // The picker asks for its options when it shows, and not when its menu opens
    answers.start()
    await page.getByTestId('action-option-core:apply-label').click()
    await page.setViewportSize(VIEWPORT)
    const trigger = page.getByTestId('rule-param-label').getByRole('button', { name: /^Label: / })
    await expect(trigger).toBeVisible()
    await trigger.evaluate(element => element.scrollIntoView({ block: 'end' }))

    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    // The click leaves the pointer on the button
    await trigger.click()
    const search = page.getByRole('textbox', { name: 'Search' })
    const surface = page.getByRole('menu').filter({ has: search })
    const options = surface.getByRole('menuitem')
    /** The menu changes its place some frames after its size. */
    async function waitForStillMenu() {
        let last = ''
        await expect
            .poll(async () => {
                const box = JSON.stringify(await surface.boundingBox())
                const isStill = box === last && box !== 'null'
                last = box
                return isStill
            })
            .toBe(true)
    }

    // The menu is open, empty and at its place before the options come
    await expect(search).toBeFocused()
    await expect(surface).toContainText('Loading…')
    await expect(options).toHaveCount(0)
    await waitForStillMenu()
    const empty = await boxOf(surface)
    const place = await boxOf(trigger)
    const pointerY = place.y + place.height / 2
    expect(empty.y + empty.height, 'the empty menu is above the pointer').toBeLessThan(pointerY)

    answers.release()
    await expect(options.filter({ hasText: names[0] })).toBeVisible()
    await waitForStillMenu()

    // It names what has the focus, so that a failure says which row took it
    const focused = () =>
        page.evaluate(() => {
            const element = document.activeElement
            if (element?.getAttribute('role') === 'menuitem') return `option ${element.textContent}`
            return element?.getAttribute('aria-label') ?? element?.tagName ?? 'nothing'
        })
    await expect.poll(focused).toBe('Search')
    await expect(search).toBeFocused()
    await expect(page.locator('[role="menuitem"]:focus')).toHaveCount(0)

    // A pointer that moves to a row still focuses it
    const target = surface.getByRole('menuitem', { name: names[1], exact: true })
    const box = await boxOf(target)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 })
    await expect(target).toBeFocused()
})
