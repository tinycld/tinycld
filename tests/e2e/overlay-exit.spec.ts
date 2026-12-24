// On web, Reanimated plays an exit on a copy of the layer and takes the copy away at `animationend`. When that event does not
// come, the copy would stay above the page and take each press.
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openMembers, openSettingsItem } from './helpers'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const help = (page: Page) => page.getByRole('dialog', { name: 'Labels', exact: true })

/** The page never gets the end of an animation. */
const loseAnimationEnds = (page: Page) =>
    page.addInitScript(() => {
        for (const name of ['animationend', 'animationcancel']) {
            window.addEventListener(name, event => event.stopImmediatePropagation(), true)
        }
    })

/** How many layers are in their exit. A backdrop has no role and no text, so Reanimated's own mark finds it. */
const exitCopies = (page: Page) =>
    page.evaluate(
        () => [...document.querySelectorAll('*')].filter(element => 'isDummy' in element).length
    )

/** An exit that interrupts a fade gets a keyframe of its own, and Reanimated has a time limit for those. */
const enterEnded = (page: Page) =>
    page.evaluate(async () => {
        await Promise.all(document.getAnimations().map(({ finished }) => finished))
    })

test('a drawer goes away when the end of its exit does not come', async ({ page }) => {
    await loseAnimationEnds(page)
    await login(page)
    await openSettingsItem(page, 'Labels')
    await button(page, 'Open help').click()
    await expect(help(page)).toBeVisible()
    await enterEnded(page)
    await button(page, 'Close').click()
    await expect(help(page)).toHaveCount(0)
    await expect.poll(() => exitCopies(page)).toBe(0)
    await button(page, 'Open help').click()
    await expect(help(page)).toBeVisible()

    // The next drawer outlives the time limit of the one before
    await button(page, 'Close').click()
    await button(page, 'Open help').click()
    await expect(help(page)).toBeVisible()
    await page.waitForTimeout(1_000)
    await expect(help(page)).toHaveCount(1)
    await expect(help(page)).toBeInViewport({ ratio: 1 })
})

test('a dialog goes away when the end of its exit does not come', async ({ page }) => {
    await loseAnimationEnds(page)
    await login(page)
    await openMembers(page)
    const dialog = page.getByRole('dialog', { name: 'Invite a person' })
    await page.getByTestId('members-invite').click()
    await expect(dialog).toBeVisible()
    await enterEnded(page)
    await button(page, 'Cancel').click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => exitCopies(page)).toBe(0)
    await page.getByTestId('members-invite').click()
    await expect(dialog).toBeVisible()
})
