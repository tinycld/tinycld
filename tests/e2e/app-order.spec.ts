// The order of the apps on the settings screen Appearance: each user has an order of their own, in the rail and in the tab
// bar of a phone. `package-order.test.ts` covers the order that is saved, and `sortable-list.test.ts` the list.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { watchSaves } from './held-writes'
import { login, loginAs, openSettingsItem, PHONE } from './helpers'

const LAYOUTS = [
    { layout: 'in a wide window', options: {}, inBar: Number.POSITIVE_INFINITY },
    // The others are in the More drawer
    { layout: 'on a phone', options: { viewport: PHONE }, inBar: 4 },
]

const namesOf = (page: Page, prefix: string) =>
    page
        .locator(`[data-testid^="${prefix}-"][data-testid$="stub"]`)
        .evaluateAll(
            (nodes, start) =>
                nodes.map(node => (node.getAttribute('data-testid') ?? '').slice(start)),
            prefix.length + 1
        )

const handle = (page: Page, name: string) => page.getByTestId(`app-order-${name}`)
const move = (page: Page, label: string, direction: 'up' | 'down') =>
    page.getByRole('button', { name: `Move ${label} ${direction}`, exact: true })

async function boxOf(target: Locator) {
    const box = await target.boundingBox()
    if (box === null) throw new Error('not on the screen')
    return box
}

/** From the handle of a lifted row to the handle of its copy, in whole pixels. */
const distanceOfCopy = (grips: Locator) =>
    grips.evaluateAll(nodes => {
        const [row, copy] = nodes.map(node => node.getBoundingClientRect())
        const whole = (value: number) => Math.round(Math.abs(value))
        return { x: whole(copy.x - row.x), y: whole(copy.y - row.y) }
    })

/** The list and the bar have this order. */
async function expectOrder(page: Page, names: string[], inBar = Number.POSITIVE_INFINITY) {
    await expect.poll(() => namesOf(page, 'app-order')).toEqual(names)
    await expect.poll(() => namesOf(page, 'nav')).toEqual(names.slice(0, inBar))
}

/** The apps in the order of the list. A spec does not know how many fixture packages there are. */
async function openOrder(page: Page): Promise<string[]> {
    await openSettingsItem(page, 'Appearance')
    await expect(handle(page, 'shortcutstub')).toBeVisible()
    return namesOf(page, 'app-order')
}

for (const { layout, options, inBar } of LAYOUTS) {
    test.describe(layout, () => {
        test.use(options)

        test('a drag changes the order, and it stays until the reset', async ({
            page,
            newMember,
        }) => {
            const saves = watchSaves(page)
            const { email, password } = await newMember()
            await loginAs(page, email, password)
            const first = await openOrder(page)
            await expectOrder(page, first, inBar)
            const last = first.at(-1) ?? ''
            await expect(page.getByTestId('app-order-reset')).toHaveCount(0)

            const grip = handle(page, last)
            await grip.scrollIntoViewIfNeeded()
            await grip.hover()
            const from = await boxOf(grip)
            const to = await boxOf(handle(page, first[0]))
            await page.mouse.down()
            // The row is lifted: its copy follows the pointer. A long first move before that ends the drag.
            await expect(grip).toHaveCount(2)
            await expect.poll(() => distanceOfCopy(grip)).toEqual({ x: 0, y: 0 })
            await page.mouse.move(from.x + 5, to.y - 4, { steps: 12 })
            await page.mouse.up()
            const changed = [last, ...first.slice(0, -1)]
            await expectOrder(page, changed, inBar)
            await expect.poll(() => saves).toHaveLength(1)
            await page.reload()
            await expectOrder(page, changed, inBar)

            await page.getByTestId('app-order-reset').click()
            await expectOrder(page, first, inBar)
            await expect(page.getByTestId('app-order-reset')).toHaveCount(0)
            await expect.poll(() => saves).toHaveLength(2)
            await page.reload()
            await expectOrder(page, first, inBar)
        })

        test('the keyboard moves an app by one place, and the focus stays on it', async ({
            page,
            newMember,
        }) => {
            const saves = watchSaves(page)
            const { email, password } = await newMember()
            await loginAs(page, email, password)
            const [, ...others] = await openOrder(page)
            const down = move(page, 'Shortcut Stub', 'down')
            const up = move(page, 'Shortcut Stub', 'up')
            await expect(up).toBeDisabled()
            await down.focus()
            const count = others.length + 1
            for (let place = 1; place < count; place++) {
                await expect(down).toBeFocused()
                await page.keyboard.press('Enter')
                await expectOrder(page, others.toSpliced(place, 0, 'shortcutstub'), inBar)
                // For a screen reader
                const text = `Shortcut Stub, position ${place + 1} of ${count}`
                await expect(page.getByText(text, { exact: true })).toBeAttached()
            }
            // A disabled button cannot keep the focus, so the other one of the row gets it
            await expect(down).toBeDisabled()
            await expect(up).toBeFocused()
            await page.keyboard.press('Enter')
            const changed = others.toSpliced(count - 2, 0, 'shortcutstub')
            await expectOrder(page, changed, inBar)
            await expect(up).toBeFocused()
            await expect.poll(() => saves).toHaveLength(count)
            await page.reload()
            await expectOrder(page, changed, inBar)
        })
    })
}

test('an app that is off is not in the list, and it comes back at its place', async ({
    page,
    startSecondServer,
}) => {
    const { url } = await startSecondServer()
    await login(page, { startAt: `${url}/a/settings` })
    const setShortcut = async (isShown: boolean) => {
        await openSettingsItem(page, 'Apps')
        const card = page.getByRole('checkbox', { name: 'Shortcut Stub', exact: true })
        await card.click()
        await expect(card).toBeChecked({ checked: isShown })
        await openSettingsItem(page, 'Appearance')
        await expect(handle(page, 'notestub')).toBeVisible()
    }
    const [shortcut, note, ...others] = await openOrder(page)
    expect([shortcut, note]).toEqual(['shortcutstub', 'notestub'])
    await move(page, 'Shortcut Stub', 'down').click()
    await expectOrder(page, [note, shortcut, ...others])

    await setShortcut(false)
    await expectOrder(page, [note, ...others])
    await move(page, 'Note Stub', 'down').click()
    const [next, ...rest] = others
    await expectOrder(page, [next, note, ...rest])

    // The second place, as before
    await setShortcut(true)
    await expectOrder(page, [next, shortcut, note, ...rest])
})
