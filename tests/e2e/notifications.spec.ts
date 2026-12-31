// The bell, the list of notifications and their settings. The fixture package `notestub` asks for the notifications, as a
// feature does. The rows that no client can ask for are in `notification-rows.spec.ts`.
import type { Locator, Page } from '@playwright/test'
import { changeAnswers } from './changed-answers'
import { readFirstFrame, watchFirstFrame } from './first-frame-helpers'
import type { NewMember } from './harness/accounts'
import { expect, test } from './harness/test'
import { watchCallAnswers, watchSaves } from './held-writes'
import {
    layoutSizeOf,
    loginAs,
    navigateToPackage,
    openSettingsItem,
    openUserMenu,
    PHONE,
    signInWith,
    signOut,
} from './helpers'
import { askForNotification } from './note-stub'

const bell = (page: Page) => page.getByTestId('notification-bell')
const list = (page: Page) => page.getByRole('dialog', { name: 'Notifications', exact: true })
const rows = (page: Page) => page.getByTestId('notification-row')
const button = (page: Page, name: string) => list(page).getByRole('button', { name, exact: true })
const unread = (count: number) =>
    count === 0 ? 'Notifications' : `Notifications (${count} unread)`
const typeSwitch = (page: Page, type: string) => page.getByTestId(`notification-type-${type}`)

const signIn = (page: Page, { email, password }: NewMember) => loginAs(page, email, password)

/** Asks for `count` notifications, and waits until the bell has them. */
async function receive(page: Page, count: number) {
    for (let index = 1; index <= count; index++) {
        await askForNotification(page)
        await expect(bell(page)).toHaveAccessibleName(unread(index))
    }
}

test('the bell counts a new notification, and a press on it opens its page', async ({
    page,
    newMember,
}) => {
    await signIn(page, await newMember())
    await expect(bell(page)).toHaveAccessibleName('Notifications')
    await bell(page).click()
    await expect(list(page)).toContainText('No notifications')
    await button(page, 'Close notifications').click()
    await expect(list(page)).toHaveCount(0)

    await receive(page, 1)
    await bell(page).click()
    await expect(rows(page)).toContainText('Note ready')
    await expect(rows(page)).toContainText('The note that you asked for is there.')
    const icon = (part: Locator) => part.locator('svg path').first().getAttribute('d')
    expect(await icon(rows(page))).toBe(await icon(page.getByTestId('nav-notestub')))
    // The browser can open it in a new tab
    await expect(rows(page)).toHaveAttribute('href', '/a/settings/about')
    await rows(page).click()
    await expect(page.getByRole('heading', { name: 'About', exact: true })).toBeVisible()
    // the address is the subject: the press goes to the address of the `href` of the row
    await expect(page).toHaveURL(/\/a\/settings\/about$/)
    await expect(list(page)).toHaveCount(0)
    await expect(bell(page)).toHaveAccessibleName('Notifications')

    // The page of the row is open already, so no change of the page closes the list
    await bell(page).click()
    await rows(page).click()
    await expect(list(page)).toHaveCount(0)
})

test('"Mark all read" and "Dismiss" stay after a reload', async ({ page, newMember }) => {
    const saves = watchSaves(page)
    await signIn(page, await newMember())
    await receive(page, 2)
    await bell(page).click()
    await expect(rows(page)).toHaveCount(2)
    await button(page, 'Mark all read').click()
    await expect(button(page, 'Mark all read')).toHaveCount(0)
    // The button is gone, and the keyboard must not lose its place
    await expect(button(page, 'Close notifications')).toBeFocused()
    await button(page, 'Dismiss Note ready').first().click()
    await expect(rows(page)).toHaveCount(1)
    await expect(button(page, 'Dismiss Note ready')).toBeFocused()
    await expect.poll(() => saves.length).toBe(2)

    await page.reload()
    await expect(bell(page)).toHaveAccessibleName('Notifications')
    await bell(page).click()
    await expect(rows(page)).toHaveCount(1)
    await expect(list(page).getByLabel('Unread', { exact: true })).toHaveCount(0)
})

test('an open list follows what the user does in another tab', async ({
    page,
    context,
    newMember,
}) => {
    await signIn(page, await newMember())
    await receive(page, 2)
    await bell(page).click()
    await expect(rows(page)).toHaveCount(2)
    const other = await context.newPage()
    // full load: the first load of a second tab
    await other.goto('/a/settings/about')
    await expect(bell(other)).toHaveAccessibleName(unread(2))

    await bell(other).click()
    await rows(other).first().click()
    await expect(bell(other)).toHaveAccessibleName(unread(1))
    await expect(list(page).getByLabel('Unread', { exact: true })).toHaveCount(1)
    await bell(other).click()
    await button(other, 'Dismiss Note ready').first().click()
    await expect(rows(page)).toHaveCount(1)
    await button(other, 'Dismiss Note ready').click()
    await expect(list(page)).toContainText('No notifications')
    await button(page, 'Close notifications').click()
    await expect(bell(page)).toHaveAccessibleName('Notifications')
})

test('with no network the changes are off, and the list says why', async ({
    page,
    context,
    newMember,
}) => {
    await signIn(page, await newMember())
    await receive(page, 1)
    await bell(page).click()
    const reason = page.getByTestId('notifications-unavailable')
    const changes = ['Mark all read', 'Dismiss Note ready']
    for (const name of changes) await expect(button(page, name)).toBeEnabled()
    await expect(reason).toHaveCount(0)

    await context.setOffline(true)
    for (const name of changes) await expect(button(page, name)).toBeDisabled()
    await expect(reason).toContainText("You're offline")

    await context.setOffline(false)
    await expect(reason).toHaveCount(0)
    await button(page, 'Mark all read').click()
    await expect(list(page).getByLabel('Unread', { exact: true })).toHaveCount(0)
})

test('a list that does not load says so, and loads after another try', async ({
    page,
    newMember,
}) => {
    let isRefused = true
    await changeAnswers(page, {
        // No rule of the server refuses this read
        refuse: ({ t, collection }) =>
            isRefused && t === 'sub' && collection === 'core/notifications'
                ? 'forbidden'
                : undefined,
    })
    await signIn(page, await newMember())
    await askForNotification(page)
    await bell(page).click()
    const failure = page.getByTestId('notifications-failure')
    await expect(failure).toContainText('The notifications did not load.')
    await expect(list(page)).not.toContainText('No notifications')

    isRefused = false
    await failure.getByRole('button', { name: 'Try again' }).click()
    await expect(rows(page)).toHaveCount(1)
    await expect(failure).toHaveCount(0)
})

test('the next user of the browser sees no notification of the user before', async ({
    page,
    context,
    newMember,
}) => {
    const [first, second] = [await newMember(), await newMember()]
    await signIn(page, first)
    await receive(page, 1)
    const other = await context.newPage()
    // full load: the first load of a second tab
    await other.goto('/a/settings/about')
    await expect(bell(other)).toHaveAccessibleName(unread(1))
    // The session ends in the other tab, with the list open here
    await bell(page).click()
    await expect(rows(page)).toHaveCount(1)
    await signOut(other)
    await other.close()
    await expect(page.getByTestId('identifier')).toBeVisible()

    await signInWith(page, second.email, second.password)
    await expect(bell(page)).toHaveAccessibleName('Notifications')
    await expect(list(page)).toHaveCount(0)
    await bell(page).click()
    await expect(list(page)).toContainText('No notifications')
    await expect(rows(page)).toHaveCount(0)
})

test('types that the user switches off stay off after a reload', async ({ page, newMember }) => {
    const saves = watchSaves(page)
    await signIn(page, await newMember())
    await openSettingsItem(page, 'Notifications')
    const [ready, mentions] = ['notestub_ready', 'comment_mention'].map(type =>
        typeSwitch(page, type)
    )
    await expect(ready).toHaveAccessibleName('Notes that are ready')
    await expect(ready).toBeChecked()
    // One after the other, with no wait for the first save
    await ready.click()
    await mentions.click()
    await expect(ready).not.toBeChecked()
    await expect(mentions).not.toBeChecked()
    await expect.poll(() => saves.length).toBe(2)

    await page.reload()
    await expect(ready).not.toBeChecked()
    await expect(mentions).not.toBeChecked()
    await expect(typeSwitch(page, 'automation')).toBeChecked()
    await ready.click()
    await expect.poll(() => saves.length).toBe(3)
    await page.reload()
    await expect(mentions).not.toBeChecked()
    await expect(ready).toBeChecked()
})

test('with no network the switches are disabled, and the screen says why', async ({
    page,
    context,
    newMember,
}) => {
    const saves = watchSaves(page)
    await signIn(page, await newMember())
    await openSettingsItem(page, 'Notifications')
    const switches = ['notestub_ready', 'comment_mention'].map(type => typeSwitch(page, type))
    const reason = page.getByTestId('notification-types-unavailable')
    for (const each of switches) await expect(each).toBeEnabled()
    await expect(reason).toHaveCount(0)

    await context.setOffline(true)
    for (const each of switches) {
        await expect(each).toBeDisabled()
        await expect(each).toBeChecked()
    }
    await expect(reason).toContainText("You're offline")

    await context.setOffline(false)
    await expect(reason).toHaveCount(0)
    await switches[0].click()
    await expect(switches[0]).not.toBeChecked()
    await expect.poll(() => saves.length).toBe(1)
})

test('a type that is off gives a message and no row, until it is on again', async ({
    page,
    server,
    newMember,
}) => {
    const answers = watchCallAnswers(page)
    const saves = watchSaves(page)
    await signIn(page, await newMember())
    const switchTo = async (isOn: boolean) => {
        await openSettingsItem(page, 'Notifications')
        await typeSwitch(page, 'notestub_ready').click()
        await expect(typeSwitch(page, 'notestub_ready')).toBeChecked({ checked: isOn })
    }
    /** Until the server made the row, or did not: it reads the switch some time after the answer. */
    const askAndWait = async () => {
        const before = answers.length
        await askForNotification(page)
        await expect.poll(() => answers.length).toBe(before + 1)
        await server.jobs.idle()
    }
    await switchTo(false)
    await expect.poll(() => saves.length).toBe(1)
    await askAndWait()
    await expect(page.getByTestId('toast-card').filter({ hasText: 'Note ready' })).toBeVisible()
    await switchTo(true)
    await expect.poll(() => saves.length).toBe(2)
    await askAndWait()
    await expect(bell(page)).toHaveAccessibleName(unread(1))
    await bell(page).click()
    await expect(rows(page)).toHaveCount(1)
})

test('only an administrator sees the types for administrators', async ({ browser, newMember }) => {
    for (const { role, count } of [
        { role: 'admin', count: 1 },
        { role: 'member', count: 0 },
    ] as const) {
        const context = await browser.newContext()
        const page = await context.newPage()
        await signIn(page, await newMember(role))
        await openSettingsItem(page, 'Notifications')
        await expect(typeSwitch(page, 'automation')).toBeVisible()
        await expect(typeSwitch(page, 'notestub_ready')).toBeVisible()
        await expect(typeSwitch(page, 'notestub_failed')).toHaveCount(count)
        await context.close()
    }
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('the bell is in the More drawer, and the list is a sheet', async ({ page, newMember }) => {
        await signIn(page, await newMember())
        const more = page.getByTestId('nav-more')
        await expect(more).toHaveAccessibleName('More')
        await askForNotification(page)
        await expect(more).toHaveAccessibleName('More (1 unread notification)')

        await openUserMenu(page)
        await expect(bell(page)).toHaveAccessibleName('Notifications (1 unread)')
        await bell(page).click()
        await expect(page.getByTestId('more-drawer')).toHaveCount(0)
        await expect(page.getByTestId('notifications-sheet')).toBeVisible()
        await expect(page.getByTestId('sheet-handle')).toBeVisible()

        for (const name of ['Mark all read', 'Close notifications', 'Dismiss Note ready']) {
            const { width, height } = await layoutSizeOf(button(page, name))
            expect.soft(Math.min(width, height), name).toBeGreaterThanOrEqual(44)
        }
        await rows(page).click()
        await expect(page.getByRole('heading', { name: 'About', exact: true })).toBeVisible()
        await expect(page.getByTestId('notifications-sheet')).toHaveCount(0)
        await expect(more).toHaveAccessibleName('More')
    })
})

test('the keys G and N open the list, and the list of the shortcuts names them', async ({
    page,
    newMember,
}) => {
    await signIn(page, await newMember())
    await expect(bell(page)).toBeVisible()
    await page.keyboard.press('g')
    await page.keyboard.press('n')
    await expect(list(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(list(page)).toHaveCount(0)
    await bell(page).focus()
    await page.keyboard.press('Enter')
    await expect(list(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(list(page)).toHaveCount(0)
    await expect(bell(page)).toBeFocused()
    await page.keyboard.press('Shift+?')
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toContainText(
        'Open the notifications'
    )
})

test.describe('the event of a package', () => {
    test('shows a message with the variant that the package gave, and gives no row', async ({
        page,
        server,
        newMember,
    }) => {
        await signIn(page, await newMember())
        await navigateToPackage(page, 'notestub')
        await page.getByTestId('notestub-ping').click()
        const toast = page.getByTestId('toast-card').filter({ hasText: 'Pinged' })
        await expect(toast).toBeVisible()
        await expect(toast.getByTestId('toast-variant-info')).toBeVisible()
        // After the row of a later event, one of this event would be there too
        await receive(page, 1)
        await server.jobs.idle()
        await bell(page).click()
        await expect(rows(page)).toHaveCount(1)
        await expect(rows(page)).toContainText('Note ready')
    })

    test.describe('with reduced motion', () => {
        test.use({ contextOptions: { reducedMotion: 'reduce' } })

        test('the message is at its place in its first frame', async ({ page, newMember }) => {
            await signIn(page, await newMember())
            await navigateToPackage(page, 'notestub')
            await expect(page.getByTestId('toast-card')).toHaveCount(0)
            await watchFirstFrame(page, '[data-testid="toast-card"]')
            await page.getByTestId('notestub-ping').click()
            await expect(page.getByTestId('toast-card').filter({ hasText: 'Pinged' })).toBeVisible()
            const frame = await readFirstFrame(page)
            expect(frame).toMatchObject({ reducedMotion: true, opacity: '1', isAtRest: true })
        })
    })
})
