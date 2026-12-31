// On web, Reanimated plays an exit on a copy of the layer and takes the copy away at `animationend`. When that event does not
// come, the copy would stay above the page and take each press.
import type { Locator, Page } from '@playwright/test'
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

/** The help drawers that are no copy of an exit. */
const openDrawers = (page: Page) =>
    help(page).evaluateAll(drawers => drawers.filter(drawer => !('isDummy' in drawer)).length)

/** An exit that interrupts a fade gets a keyframe of its own, and Reanimated has a time limit for those. */
const enterEnded = (dialog: Locator) =>
    dialog.evaluate(async element => {
        // The backdrop is beside the layer, so it is in the same host below the body
        let host = element
        while (host.parentElement && host.parentElement !== document.body) host = host.parentElement
        const animations = host.getAnimations({ subtree: true })
        // An animation that is cancelled is over too
        await Promise.allSettled(animations.map(({ finished }) => finished))
    })

test('a slow page shows the exit of a drawer to its end', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Labels')
    await button(page, 'Open help').click()
    await expect(help(page)).toBeVisible()
    await enterEnded(help(page))
    // Blocks the page for twice the length of the exit, from its start. The browser sends the end event only for an exit
    // that nothing cut.
    await page.evaluate(() => {
        const isCopy = (node: EventTarget | null) => node instanceof Element && 'isDummy' in node
        const ends: string[] = []
        Object.assign(window, { exitEnds: ends })
        document.addEventListener('animationend', ({ target, isTrusted }) => {
            const isLayer = target instanceof Element && target.getAttribute('role') === 'dialog'
            if (isTrusted && isLayer && isCopy(target)) ends.push('end')
        })
        const observer = new MutationObserver(records => {
            if (!records.some(({ addedNodes }) => [...addedNodes].some(isCopy))) return
            observer.disconnect()
            const start = performance.now()
            while (performance.now() - start < 400);
        })
        observer.observe(document.body, { childList: true, subtree: true })
    })
    await button(page, 'Close').click()
    // No locator with a role finds the drawer from the start of its exit
    await expect(help(page)).toHaveCount(0)
    await expect.poll(() => exitCopies(page)).toBe(0)
    expect(await page.evaluate(() => Reflect.get(window, 'exitEnds'))).toEqual(['end'])
})

test('a press during the exit of a question goes to the dialog below it', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Rules')
    await page.getByTestId('rule-new').click()
    await page.getByTestId('rule-name').fill('Draft')
    await page.keyboard.press('Escape')
    const question = page.getByRole('dialog', { name: 'Discard changes?', exact: true })
    await expect(question).toBeVisible()
    await enterEnded(question)
    // An exit that never ends by itself: the press comes before the time limit takes the copy away
    await page.addStyleTag({ content: '* { animation-duration: 60s !important; }' })
    await button(page, 'Keep editing').click()
    await page.mouse.click(5, 5)
    await expect(question).toBeVisible()
})

test('a drawer goes away when the end of its exit does not come', async ({ page }) => {
    await loseAnimationEnds(page)
    // The time limit of an exit is a timer of the page
    await page.clock.install()
    await login(page)
    await openSettingsItem(page, 'Labels')
    await button(page, 'Open help').click()
    await expect(help(page)).toBeVisible()
    await enterEnded(help(page))
    await button(page, 'Close').click()
    await expect(help(page)).toHaveCount(0)
    await expect.poll(() => exitCopies(page)).toBe(0)
    await button(page, 'Open help').click()
    await expect(help(page)).toBeVisible()

    // The next drawer outlives the time limit of the one before
    await button(page, 'Close').click()
    await button(page, 'Open help').click()
    // The copy of the one before can still be there, with the same name
    await expect.poll(() => openDrawers(page)).toBe(1)
    await page.clock.fastForward(1_000)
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
    await enterEnded(dialog)
    await button(page, 'Cancel').click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => exitCopies(page)).toBe(0)
    await page.getByTestId('members-invite').click()
    await expect(dialog).toBeVisible()
})
