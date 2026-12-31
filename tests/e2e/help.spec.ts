// The help: the hub, the page of a topic, the drawer and the search. The cases of the body of a topic, such as its links
// and its tables, are in `help-markdown.spec.ts`.
import type { Page } from '@playwright/test'
import { readFirstFrame, watchFirstFrame } from './first-frame-helpers'
import { expect, test } from './harness/test'
import {
    appShell,
    login,
    openSettingsItem,
    openUserMenu,
    PHONE,
    signInWith,
    signOut,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
    helpTopicLink as topicLink,
} from './helpers'
import { slowAnimationFrames } from './slow-frames'

const LAYOUTS = [
    { layout: 'in a wide window', options: {}, isPhone: false },
    { layout: 'on a phone', options: { viewport: PHONE }, isPhone: true },
]

const SEARCH_KEYS = 'ControlOrMeta+/'
const NOT_FOUND = 'This topic does not exist or does not apply here.'

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const hubField = (page: Page) => page.getByPlaceholder('Search help topics')
const helpIcon = (page: Page) => page.getByRole('button', { name: 'Open help', exact: true })
const drawer = (page: Page, title: string) => page.getByRole('dialog', { name: title, exact: true })
const search = (page: Page) => page.getByRole('dialog', { name: 'Search help' })
const searchField = (page: Page) => page.getByRole('combobox', { name: 'Search help' })
/** A result of the search, by the id of its topic of core. */
const option = (page: Page, id: string) =>
    search(page).locator(`[role="option"][id$="-core:${id}"]`)
/** `login` opens the settings page. A spec waits for it: a change of the page closes a search that is open. */
const startPage = (page: Page) => page.getByTestId('settings-index')

for (const { layout, options, isPhone } of LAYOUTS) {
    test.describe(layout, () => {
        test.use(options)

        test('the hub finds a topic by a word of its text, and opens its page', async ({
            page,
        }) => {
            await login(page)
            if (isPhone) await openUserMenu(page)
            await page.getByTestId('nav-help').click()
            await expect(heading(page, 'Help')).toBeVisible()
            await expect(topicLink(page, 'servers')).toBeVisible()

            // Only the text of this topic has the words
            await hubField(page).fill('Forgot password?')
            await expect(topicLink(page, 'signing-in')).toContainText('Signing in')
            await expect(topicLink(page, 'servers')).toHaveCount(0)
            await hubField(page).fill('zebra')
            await expect(page.getByText('No topics match “zebra”.')).toBeVisible()

            await hubField(page).fill('signing')
            await topicLink(page, 'signing-in').click()
            await expect(heading(page, 'Signing in')).toBeVisible()
            await expect(heading(page, 'If you forgot your password')).toBeVisible()
            // the address is the subject: a topic of the hub is a page with an address of its own
            await expect(page).toHaveURL(/\/a\/help\/core\/signing-in$/)
            await expect(page).toHaveTitle('TinyCld: Test Organization — Help — Signing in')
            await page.getByTestId('help-back').click()
            await expect(hubField(page)).toBeVisible()
        })

        test('the icon of a screen opens its topic, and the drawer gives the focus back', async ({
            page,
        }) => {
            await login(page)
            await openSettingsItem(page, 'Servers')
            await helpIcon(page).click()
            const topic = drawer(page, 'Servers')
            await expect(topic.getByRole('heading', { name: 'To add a server' })).toBeVisible()
            await expect(topic).toBeInViewport({ ratio: 1 })

            // The text is longer than the drawer
            const end = topic.getByText('Continue only if you know that server')
            await end.evaluate(text => text.scrollIntoView({ block: 'end' }))
            await expect(topic.getByRole('button', { name: 'Close', exact: true })).toBeInViewport()
            await expect(topic.getByRole('link', { name: 'Read all help' })).toBeInViewport()

            await page.keyboard.press('Escape')
            await expect(topic).toHaveCount(0)
            await expect(helpIcon(page)).toBeFocused()

            await helpIcon(page).click()
            await topic.getByRole('link', { name: 'Read all help' }).click()
            await expect(hubField(page)).toBeVisible()
            await expect(topic).toHaveCount(0)
        })

        test('the search works with the keyboard', async ({ page }) => {
            await login(page)
            await openSettingsItem(page, 'Servers')
            await helpIcon(page).focus()
            await page.keyboard.press(SEARCH_KEYS)
            await expect(searchField(page)).toBeFocused()
            const first = search(page).getByRole('option').first()
            const second = search(page).getByRole('option').nth(1)
            await expect(first).toHaveAttribute('aria-selected', 'true')
            await page.keyboard.press('ArrowDown')
            await expect(second).toHaveAttribute('aria-selected', 'true')
            await expect(first).toHaveAttribute('aria-selected', 'false')
            const secondId = await second.getAttribute('id')
            await expect(searchField(page)).toHaveAttribute('aria-activedescendant', `${secondId}`)
            await page.keyboard.press('ArrowUp')
            await page.keyboard.press('ArrowUp')
            const last = search(page).getByRole('option').last()
            await expect(last).toHaveAttribute('aria-selected', 'true')
            // The list scrolls with the selection
            await expect(last).toBeInViewport({ ratio: 0.9 })

            await page.keyboard.type('zebra')
            await expect(search(page).getByText('No topics match “zebra”.')).toBeVisible()
            await page.keyboard.press('Enter')
            await expect(searchField(page)).toBeFocused()

            await searchField(page).fill('Forgot password?')
            await expect(option(page, 'signing-in')).toHaveAttribute('aria-selected', 'true')
            await expect(option(page, 'signing-in')).toContainText('Signing in')
            await page.keyboard.press('Enter')
            await expect(search(page)).toHaveCount(0)
            const topic = drawer(page, 'Signing in')
            await expect(topic.getByText('Forgot password?')).toBeVisible()
            // Not to the search, which is gone
            await page.keyboard.press('Escape')
            await expect(topic).toHaveCount(0)
            await expect(helpIcon(page)).toBeFocused()
        })

        test('Escape, the keys of the search and a press outside close it', async ({ page }) => {
            await login(page)
            await openSettingsItem(page, 'Servers')
            await helpIcon(page).focus()
            await page.keyboard.press(SEARCH_KEYS)
            await page.keyboard.type('labels')
            await expect(option(page, 'labels')).toBeVisible()
            await page.keyboard.press('Escape')
            await expect(search(page)).toHaveCount(0)
            await expect(helpIcon(page)).toBeFocused()

            await page.keyboard.press(SEARCH_KEYS)
            await expect(searchField(page)).toHaveValue('')
            await page.keyboard.press(SEARCH_KEYS)
            await expect(search(page)).toHaveCount(0)

            await page.keyboard.press(SEARCH_KEYS)
            await expect(search(page)).toBeVisible()
            await page.mouse.click(5, (page.viewportSize()?.height ?? 0) - 5)
            await expect(search(page)).toHaveCount(0)

            await page.keyboard.press(SEARCH_KEYS)
            await option(page, 'labels').click()
            await expect(drawer(page, 'Labels')).toBeVisible()
        })
    })
}

test('each settings screen with a topic has its icon', async ({ page }) => {
    await login(page)
    const topics = [
        ['Labels', 'Labels'],
        ['Appearance', 'Light and dark themes'],
        ['Branding', 'Organization branding'],
        ['Groups', 'Groups'],
        ['Servers', 'Servers'],
        ['About', 'When the app has a new version'],
    ]
    for (const [screen, title] of topics) {
        await openSettingsItem(page, screen)
        await expect(heading(page, screen)).toBeVisible()
        await helpIcon(page).click()
        await expect(drawer(page, title)).toBeVisible()
        await page.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(drawer(page, title)).toHaveCount(0)
    }
})

test('the hub opens the topic of the themes', async ({ page }) => {
    await login(page)
    await page.getByTestId('nav-help').click()
    await topicLink(page, 'themes').click()
    await expect(heading(page, 'Light and dark themes')).toBeVisible()
    await expect(heading(page, 'To choose the accent color')).toBeVisible()
})

// full load: the test is of old addresses, which no link of the app has
test('the page of a package has its topics, and an address with no topic says so', async ({
    page,
}) => {
    await login(page, { startAt: '/a/help/core' })
    await expect(heading(page, 'TinyCld help')).toBeVisible()
    await expect(topicLink(page, 'groups')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Report an issue with TinyCld' })).toBeVisible()

    // Each one is the first load of an old address
    await page.goto('/a/help/core/no-such-topic')
    await expect(page.getByText(NOT_FOUND)).toBeVisible()
    await page.goto('/a/help/gizmos/colors')
    await expect(page.getByText(NOT_FOUND)).toBeVisible()
    await page.goto('/a/help/gizmos')
    await expect(page.getByText('There is no help for this app here.')).toBeVisible()
    await page.getByTestId('help-back').click()
    await expect(topicLink(page, 'servers')).toBeVisible()
})

test('the drawer closes with a new page', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Servers')
    await helpIcon(page).click()
    await expect(drawer(page, 'Servers')).toBeVisible()
    await page.goBack()
    await expect(page.getByTestId('settings-index')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('the next user does not see the open drawer of the last one', async ({ page, context }) => {
    await login(page)
    await openSettingsItem(page, 'Servers')
    await helpIcon(page).click()
    await expect(drawer(page, 'Servers')).toBeVisible()
    // The drawer covers the sign-out of its own tab
    const other = await context.newPage()
    await other.goto('/')
    await expect(appShell(other)).toBeVisible()
    await signOut(other)
    await expect(page.getByTestId('identifier')).toBeVisible()

    // With no new load of the page: the stores live on
    await signInWith(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
    await expect(appShell(page)).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
})

// A dialog makes the page below it inert, and some dialogs have a help icon
test('a topic opens above a dialog, and the dialog stays', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Labels')
    await page.getByRole('button', { name: 'New label', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'New label' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Close', exact: true }).focus()
    await page.keyboard.press(SEARCH_KEYS)
    await option(page, 'labels').click()
    const topic = drawer(page, 'Labels')
    await topic.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(topic).toHaveCount(0)
    await expect(dialog).toBeVisible()
})

test('a text that did not load says so, and loads after another try', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Servers')
    await expect(helpIcon(page)).toBeVisible()
    await page.route('**/assets/**', route => route.abort())
    await helpIcon(page).click()
    const topic = drawer(page, 'Servers')
    await expect(topic.getByRole('alert')).toHaveText('This topic did not load.')
    await page.unroute('**/assets/**')
    await topic.getByRole('button', { name: 'Try again' }).click()
    await expect(topic.getByText('To add a server')).toBeVisible()
    await expect(topic.getByRole('alert')).toHaveCount(0)
})

test('a search that could not read each text says so', async ({ page }) => {
    await login(page, { startAt: '/a/help' })
    await expect(topicLink(page, 'servers')).toBeVisible()
    await page.route('**/assets/**', route => route.abort())
    const text = 'No topics match “zebra”, but the text of some topics did not load.'
    await hubField(page).fill('zebra')
    await expect(page.getByTestId('help-topics').getByText(text)).toBeVisible()
    await page.keyboard.press('Tab')
    await page.keyboard.press(SEARCH_KEYS)
    await searchField(page).fill('zebra')
    await expect(search(page).getByText(text)).toBeVisible()
})

test('a text loads by itself when the network is back', async ({ page, context }) => {
    await login(page)
    await openSettingsItem(page, 'Servers')
    await expect(helpIcon(page)).toBeVisible()
    await context.setOffline(true)
    await helpIcon(page).click()
    const topic = drawer(page, 'Servers')
    await expect(topic.getByRole('alert')).toHaveText('This topic did not load.')
    await context.setOffline(false)
    await expect(topic.getByText('To add a server')).toBeVisible()
})

// An input was given the focus a frame after the search opened, so the first keys went to the page on a busy computer
test('the first key after the shortcut reaches the search', async ({ page }) => {
    await slowAnimationFrames(page)
    await login(page, { landed: startPage(page) })
    await page.keyboard.press(SEARCH_KEYS)
    await page.keyboard.type('servers')
    await expect(searchField(page)).toHaveValue('servers')
})

// On a busy computer the sizes of the rows came after the key, and the list did not scroll
test('the list scrolls to a row that a key selected before the sizes were known', async ({
    page,
}) => {
    await page.setViewportSize(PHONE)
    await page.addInitScript(() => {
        const Observer = window.ResizeObserver
        window.ResizeObserver = class extends Observer {
            constructor(callback: ResizeObserverCallback) {
                super((...args) => window.setTimeout(callback, 1_000, ...args))
            }
        }
    })
    await login(page, { landed: startPage(page) })
    await page.keyboard.press(SEARCH_KEYS)
    const options = search(page).getByRole('option')
    await expect(options.first()).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowUp')
    await expect(options.last()).toHaveAttribute('aria-selected', 'true')
    await expect(options.last()).toBeInViewport({ ratio: 0.9 })
})

test('the keys of an input method stay with it', async ({ page }) => {
    await login(page, { landed: startPage(page) })
    await page.keyboard.press(SEARCH_KEYS)
    const first = search(page).getByRole('option').first()
    await expect(first).toHaveAttribute('aria-selected', 'true')
    // Playwright cannot start a composition, so these are the events of one
    const wasTaken = await searchField(page).evaluate(field =>
        [
            { key: 'ArrowDown', isComposing: true },
            { key: 'Enter', isComposing: true },
            { key: 'Escape', isComposing: true },
            // Safari ends the composition before it sends the key
            { key: 'Escape', keyCode: 229 },
        ].map(init => {
            const press = { ...init, bubbles: true, cancelable: true }
            return !field.dispatchEvent(new KeyboardEvent('keydown', press))
        })
    )
    expect(wasTaken).toEqual([false, false, false, false])
    await expect(first).toHaveAttribute('aria-selected', 'true')
    await expect(search(page)).toBeVisible()
})

test.describe('with reduced motion', () => {
    test.use({ contextOptions: { reducedMotion: 'reduce' } })

    test('the search opens with no animation', async ({ page }) => {
        await login(page, { landed: startPage(page) })
        // The layer: the backdrop and the search
        await watchFirstFrame(page, ':has(> [role="dialog"][aria-label="Search help"])')
        await page.keyboard.press(SEARCH_KEYS)
        await expect(search(page)).toBeVisible()
        const frame = await readFirstFrame(page)
        expect(frame.reducedMotion).toBe(true)
        expect(frame.animations).toEqual([])
    })
})
