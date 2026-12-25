// A menu that opens from inside a core Drawer. On a phone the menu is a Sheet, and an overlay Drawer draws after the app
// tree, so the Sheet must draw above the Drawer that opened it. No screen of core has a Drawer with such a menu, so the
// cases run on the landing screen of the fixture package (`components/DrawerMenuDemo.tsx`). The confirm of a group member,
// which is a Sheet above the drawer of a group, is in `groups.spec.ts`.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, PHONE } from './helpers'
import { openReportStub } from './reports-helpers'

const WIDE = { width: 1280, height: 800 }

/**
 * Whether the element is painted topmost at its centre point (nothing covers it).
 *
 * The open sheet is modal, so the overlay module marks the rest of the document `inert`, and hit testing skips inert
 * nodes: a plain elementFromPoint (and a Playwright click) passes straight through a drawer that is painted over the
 * sheet. The probe lifts `inert` and puts it back in one synchronous task (no frame is painted and React does not run in
 * between), so the hit test reads the paint order alone.
 */
function isTopmostAtCentre(target: Locator) {
    return target.evaluate(el => {
        const inert = Array.from(document.querySelectorAll('[inert]'))
        for (const node of inert) node.removeAttribute('inert')
        const r = el.getBoundingClientRect()
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        for (const node of inert) node.setAttribute('inert', '')
        return !!hit && el.contains(hit)
    })
}

/** Opens the drawer of the landing screen, and the menu in it. */
async function openDrawerMenu(page: Page, viewport: { width: number; height: number }) {
    await login(page)
    await openReportStub(page)
    await page.setViewportSize(viewport)
    await page.getByTestId('salesstub-drawer-open').click()
    const drawer = page.getByTestId('salesstub-drawer')
    await expect(drawer).toBeVisible()
    await drawer.getByTestId('salesstub-drawer-menu-trigger').click()
    const menu = page.getByTestId('salesstub-drawer-menu')
    await expect(menu).toBeVisible()
    return { drawer, menu }
}

test.describe('a menu opened inside a drawer', () => {
    test('chooses a menu item from the sheet above the drawer on a phone', async ({ page }) => {
        const { drawer, menu } = await openDrawerMenu(page, PHONE)
        await expect(menu.getByTestId('sheet-handle')).toBeVisible()
        const south = page.getByTestId('salesstub-drawer-menu-south')
        await expect(south).toBeVisible()

        await expect.poll(() => isTopmostAtCentre(south)).toBe(true)

        await south.click()
        await expect(menu).toBeHidden()
        await expect(drawer.getByTestId('salesstub-drawer-chosen')).toHaveText('South')
        // The choice closed only the menu: the drawer is still open
        await expect(drawer).toBeVisible()
    })

    test('chooses a menu item from the popover inside the drawer on a wide window', async ({
        page,
    }) => {
        const { drawer, menu } = await openDrawerMenu(page, WIDE)
        // A popover, not a sheet
        await expect(menu.getByTestId('sheet-handle')).toHaveCount(0)
        const east = page.getByTestId('salesstub-drawer-menu-east')
        await expect.poll(() => isTopmostAtCentre(east)).toBe(true)

        await east.click()
        await expect(menu).toBeHidden()
        await expect(drawer.getByTestId('salesstub-drawer-chosen')).toHaveText('East')
        await expect(drawer).toBeVisible()
    })

    test('a press beside the drawer closes only the menu popover on a wide window, then the drawer', async ({
        page,
    }) => {
        const { drawer, menu } = await openDrawerMenu(page, WIDE)
        await expect(menu.getByTestId('sheet-handle')).toHaveCount(0)

        // The drawer is anchored right; the backdrop fills the window beside it
        await page.mouse.click(100, WIDE.height / 2)
        await expect(menu).toBeHidden()
        await expect(drawer).toBeVisible()

        await page.mouse.click(100, WIDE.height / 2)
        await expect(drawer).toBeHidden()
    })

    test('Escape closes the menu sheet and keeps the drawer on a phone, then closes the drawer', async ({
        page,
    }) => {
        const { drawer, menu } = await openDrawerMenu(page, PHONE)
        await expect(menu.getByTestId('sheet-handle')).toBeVisible()

        await page.keyboard.press('Escape')
        await expect(menu).toBeHidden()
        await expect(drawer).toBeVisible()

        await page.keyboard.press('Escape')
        await expect(drawer).toBeHidden()
    })

    test('Escape closes the menu popover and keeps the drawer on a wide window, then closes the drawer', async ({
        page,
    }) => {
        const { drawer, menu } = await openDrawerMenu(page, WIDE)
        await expect(menu.getByTestId('sheet-handle')).toHaveCount(0)

        await page.keyboard.press('Escape')
        await expect(menu).toBeHidden()
        await expect(drawer).toBeVisible()

        await page.keyboard.press('Escape')
        await expect(drawer).toBeHidden()
    })
})
