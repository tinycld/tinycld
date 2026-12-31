// A layer that comes in takes the focus while it is still outside the screen. The browser then scrolls each scroll
// container around it to show the field, so the field is at its last place at once and nobody sees the layer slide in.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openSettingsItem, PHONE } from './helpers'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const nameInput = (page: Page) => page.getByRole('textbox', { name: 'Name', exact: true })

interface Enter {
    /** The elements around the layer that were scrolled in a frame. */
    scrolled: string[]
    /** The largest distance of the layer from its last place in a frame where it had the focus. */
    farthest: number
}

declare global {
    interface Window {
        __endEnter?: () => Enter
    }
}

/** Reads the layer with this name in each frame, from before it opens until it is at rest. */
async function watchEnter(page: Page, name: string, open: () => Promise<void>): Promise<Enter> {
    await page.evaluate(label => {
        const scrolled = new Set<string>()
        const places: { x: number; y: number }[] = []
        const layer = () => document.querySelector(`[role="dialog"][aria-label="${label}"]`)
        const read = () => {
            const surface = layer()
            for (let at = surface?.parentElement; at; at = at.parentElement) {
                if (at.scrollTop === 0 && at.scrollLeft === 0) continue
                scrolled.add(`${at.tagName} "${at.className}"`)
            }
            if (surface?.contains(document.activeElement)) {
                const { x, y } = surface.getBoundingClientRect()
                places.push({ x, y })
            }
            frame = requestAnimationFrame(read)
        }
        let frame = requestAnimationFrame(read)
        window.__endEnter = () => {
            cancelAnimationFrame(frame)
            const last = places.at(-1)
            const distances = places.map(({ x, y }) =>
                last ? Math.hypot(x - last.x, y - last.y) : 0
            )
            return { scrolled: [...scrolled], farthest: Math.max(0, ...distances) }
        }
    }, name)
    await open()
    await expect(page.getByRole('dialog', { name, exact: true })).toBeInViewport({ ratio: 1 })
    const enter = await page.evaluate(() => window.__endEnter?.())
    if (enter === undefined) throw new Error('the page loaded again')
    return enter
}

/** Stops the next enter animation of the layer with this name halfway, so that a slow machine does not end it. */
const holdEnter = (page: Page, name: string) =>
    page.evaluate(label => {
        document.addEventListener('animationstart', function hold({ target }) {
            if (!(target instanceof HTMLElement) || target.ariaLabel !== label) return
            document.removeEventListener('animationstart', hold)
            for (const enter of target.getAnimations()) {
                enter.pause()
                enter.currentTime = 100
            }
            target.dataset.isHeld = 'true'
        })
    }, name)

/** The place where the layer starts to go, without its animation. Reanimated puts a copy of the layer there. */
const watchExit = (page: Page, name: string) =>
    page.evaluateHandle(label => {
        const exit = { left: null as number | null }
        new MutationObserver((_changes, observer) => {
            const copies = document.querySelectorAll<HTMLElement>(`[aria-label="${label}"]`)
            for (const copy of copies) {
                if (copy.style.animationName !== 'SlideOutRight') continue
                const parentLeft = copy.offsetParent?.getBoundingClientRect().left ?? 0
                exit.left = parentLeft + copy.offsetLeft
                observer.disconnect()
            }
        }).observe(document.body, { childList: true, subtree: true })
        return exit
    }, name)

test('a drawer that closes while it comes in slides out from its place', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Groups')
    await button(page, 'New group').click()
    await nameInput(page).fill('Leavers')
    await button(page, 'Save').click()
    const drawer = page.getByRole('dialog', { name: 'Leavers', exact: true })
    await expect(drawer).toBeInViewport({ ratio: 1 })
    const left = (await drawer.boundingBox())?.x
    await drawer.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(drawer).toHaveCount(0)

    await holdEnter(page, 'Leavers')
    await page.getByTestId('group-row-Leavers').click()
    await expect(drawer).toHaveAttribute('data-is-held', 'true')
    // The layer renders again when its size is known, which is at a frame
    await page.evaluate(
        () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
    const exit = await watchExit(page, 'Leavers')
    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    expect(await exit.evaluate(({ left }) => left)).toBe(left)
})

test.describe('on a phone, the focus scrolls nothing while', () => {
    test.use({ viewport: PHONE })

    test('a sheet above the tab bar comes in', async ({ page }) => {
        await login(page)
        await openSettingsItem(page, 'Labels')
        const open = () => button(page, 'New label').click()
        const { scrolled, farthest } = await watchEnter(page, 'New label', open)
        expect(scrolled).toEqual([])
        expect(farthest).toBeGreaterThan(50)
        await expect(nameInput(page)).toBeFocused()
    })

    test('a drawer and a sheet above it come in', async ({ page }) => {
        await login(page)
        await openSettingsItem(page, 'Groups')
        await button(page, 'New group').click()
        await nameInput(page).fill('Sliders')
        await button(page, 'Save').click()
        const drawer = page.getByRole('dialog', { name: 'Sliders', exact: true })
        await drawer.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(drawer).toHaveCount(0)

        const openDrawer = () => page.getByTestId('group-row-Sliders').click()
        expect((await watchEnter(page, 'Sliders', openDrawer)).scrolled).toEqual([])

        const openSheet = () => button(page, 'Edit group').click()
        const { scrolled, farthest } = await watchEnter(page, 'Edit group', openSheet)
        expect(scrolled).toEqual([])
        expect(farthest).toBeGreaterThan(50)
        await expect(nameInput(page)).toBeFocused()
    })
})
