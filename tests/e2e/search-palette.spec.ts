// The search of the app, over two fixture packages. The text of a search has its unit tests in `parse-query.test.ts`, and
// the order of the rows in `merge-rows.test.ts`. `core-alone/search.spec.ts` has the app with no package.
import type { Page, WebSocket } from '@playwright/test'
import { readFirstFrame, watchFirstFrame } from './first-frame-helpers'
import { expect, test } from './harness/test'
import {
    layoutSizeOf,
    login,
    navigateToPackage,
    openUserMenu,
    PHONE,
    signInWith,
    signOut,
    TEST_COLLABORATOR_EMAIL,
    TEST_COLLABORATOR_PASSWORD,
} from './helpers'
import { slowAnimationFrames } from './slow-frames'

const ALPHA = 'searchalphastub'
const BETA = 'searchbetastub'

const palette = (page: Page) => page.getByRole('dialog', { name: 'Search', exact: true })
const field = (page: Page) => page.getByRole('combobox', { name: 'Search across packages' })
const chip = (page: Page, name: string) => page.getByTestId(`search-chip-${name}`)
const rows = (page: Page) => palette(page).getByRole('option')
const row = (page: Page, text: string) => rows(page).filter({ hasText: text })

/** With the package of the page as a chip. The slash is a letter in an open search, so do not call it then. */
async function openSearch(page: Page): Promise<void> {
    await page.keyboard.press('/')
    await expect(palette(page)).toBeVisible()
}

/** With no chip, from a page of alpha. */
async function openSearchOfAll(page: Page): Promise<void> {
    await openSearch(page)
    await expect(chip(page, ALPHA)).toBeVisible()
    await page.keyboard.press('Backspace')
    await expect(chip(page, ALPHA)).toHaveCount(0)
}

async function startInAlpha(page: Page): Promise<void> {
    await login(page)
    await navigateToPackage(page, ALPHA)
}

test('opens with the package of the page as a chip, and a backspace takes it away', async ({
    page,
}) => {
    await startInAlpha(page)
    await openSearch(page)
    await expect(chip(page, ALPHA)).toBeVisible()
    await expect(field(page)).toHaveValue('')
    await expect(palette(page).getByText('Type at least 2 characters')).toBeVisible()
    await page.keyboard.press('Backspace')
    await expect(chip(page, ALPHA)).toHaveCount(0)
})

test('the name of a package with a colon becomes a chip, which a press takes away', async ({
    page,
}) => {
    await startInAlpha(page)
    await openSearchOfAll(page)
    await page.keyboard.type(BETA)
    await expect(palette(page).getByText(`: scope to ${BETA}`)).toBeVisible()
    await page.keyboard.type(': bud')
    await expect(chip(page, BETA)).toBeVisible()
    await expect(field(page)).toHaveValue('bud')

    await palette(page).getByRole('button', { name: 'Remove Search Beta' }).click()
    await expect(chip(page, BETA)).toHaveCount(0)
    await expect(field(page)).toHaveValue('bud')
    await expect(field(page)).toBeFocused()
})

test('with no chip, it searches each package, and each row names its package', async ({ page }) => {
    await startInAlpha(page)
    await openSearchOfAll(page)
    await page.keyboard.type('onboarding')
    const ofAlpha = row(page, 'Alpha onboarding subtitle')
    const ofBeta = row(page, 'Beta onboarding subtitle')
    await expect(ofAlpha.getByText('Search Alpha', { exact: true })).toBeVisible()
    await expect(ofBeta.getByText('Search Beta', { exact: true })).toBeVisible()
    await expect(page.getByTestId('search-section-heading')).toHaveCount(0)
})

test('two chips put the rows below the name of their package', async ({ page }) => {
    await startInAlpha(page)
    await openSearchOfAll(page)
    await page.keyboard.type(`${ALPHA}: ${BETA}: onboarding`)
    await expect(chip(page, ALPHA)).toBeVisible()
    await expect(chip(page, BETA)).toBeVisible()
    const headings = page.getByTestId('search-section-heading')
    await expect(headings).toHaveText(['Search Alpha', 'Search Beta'])
    await expect(rows(page)).toHaveCount(2)
})

test('one chip gives the rows of that package, and no row names it', async ({ page }) => {
    await startInAlpha(page)
    await openSearch(page)
    await page.keyboard.type('onboarding')
    const ofAlpha = row(page, 'Alpha onboarding subtitle')
    await expect(ofAlpha).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    await expect(ofAlpha.getByText('Search Alpha', { exact: true })).toHaveCount(0)
})

test('a term with a minus sign takes rows away', async ({ page }) => {
    await startInAlpha(page)
    await openSearchOfAll(page)
    // Both rows of beta have "review", and only one has "onboarding"
    await page.keyboard.type(`${BETA}: review -onboarding`)
    await expect(row(page, 'Beta budget subtitle')).toBeVisible()
    await expect(row(page, 'Beta onboarding subtitle')).toHaveCount(0)
})

test('Enter opens the selected row, and the arrows select it', async ({ page }) => {
    await startInAlpha(page)
    await openSearch(page)
    await page.keyboard.type('roadmap')
    await expect(rows(page)).toHaveCount(2)
    const [newest, older] = [rows(page).first(), rows(page).nth(1)]
    await expect(newest).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await expect(older).toHaveAttribute('aria-selected', 'true')
    await expect(newest).toHaveAttribute('aria-selected', 'false')
    const id = await older.getAttribute('id')
    await expect(field(page)).toHaveAttribute('aria-activedescendant', `${id}`)
    await page.keyboard.press('ArrowDown')
    await expect(newest).toHaveAttribute('aria-selected', 'true')

    await field(page).fill('Onboarding checklist')
    await expect(row(page, 'Alpha onboarding subtitle')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(palette(page)).toHaveCount(0)
    await expect(page.getByTestId(`${ALPHA}-detail`)).toHaveText('alpha-1')
})

test('a slash in a text field is a letter', async ({ page }) => {
    await login(page)
    await page.getByTestId('nav-help').click()
    const searchBox = page.getByPlaceholder('Search help topics')
    await searchBox.click()
    await page.keyboard.press('/')
    await expect(searchBox).toHaveValue('/')
    await expect(palette(page)).toHaveCount(0)
})

test('Escape closes it and opens nothing', async ({ page }) => {
    await startInAlpha(page)
    const url = page.url()
    await openSearch(page)
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)
    expect(page.url()).toBe(url)
})

test('a new opening does not send the last search again', async ({ page }) => {
    const sent: string[] = []
    page.on('websocket', (socket: WebSocket) =>
        socket.on('framesent', ({ payload }) => {
            if (String(payload).includes(`${ALPHA}.search`)) sent.push(String(payload))
        })
    )
    await startInAlpha(page)
    await openSearch(page)
    await page.keyboard.type('onboarding')
    await expect(row(page, 'Alpha onboarding subtitle')).toBeVisible()
    expect(sent.some(call => call.includes('onboarding'))).toBe(true)
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)

    sent.length = 0
    await openSearch(page)
    await expect(rows(page)).toHaveCount(0)
    await page.keyboard.type('quarterly')
    await expect(row(page, 'Alpha roadmap subtitle')).toBeVisible()
    expect(sent.length).toBeGreaterThan(0)
    expect(sent.filter(call => call.includes('onboarding'))).toEqual([])
})

// On a busy machine, a focus that comes some frames after the search loses the first keys. Slow frames make that certain.
test('the first key after the opening goes to the field', async ({ page }) => {
    await slowAnimationFrames(page)
    await startInAlpha(page)
    await openSearch(page)
    await page.keyboard.type('roadmap')
    await expect(field(page)).toHaveValue('roadmap')
})

test('keys that come before the code of the search has loaded are not lost', async ({ page }) => {
    let letGo = () => {}
    const held = new Promise<void>(resolve => {
        letGo = resolve
    })
    // The names of the files say nothing, so a text of the content finds its file
    await page.route('**/assets/chunk-*.js', async route => {
        const response = await route.fetch()
        if ((await response.text()).includes(': scope to ')) await held
        await route.fulfill({ response })
    })
    await startInAlpha(page)
    await page.keyboard.press('/')
    const early = page.getByLabel('Search across packages')
    await expect(early).toBeFocused()
    await page.keyboard.type('road')
    // The plain text, with no chip yet: the content is not there
    await expect(early).toHaveValue(`${ALPHA}: road`)
    await expect(chip(page, ALPHA)).toHaveCount(0)
    letGo()
    await expect(chip(page, ALPHA)).toBeVisible()
    await expect(field(page)).toBeFocused()
    await page.keyboard.type('map')
    await expect(field(page)).toHaveValue('roadmap')
    await expect(row(page, 'Alpha planning subtitle')).toBeVisible()
})

test.describe('with reduced motion', () => {
    test.use({ contextOptions: { reducedMotion: 'reduce' } })

    test('it opens with no animation', async ({ page }) => {
        await startInAlpha(page)
        await watchFirstFrame(page, '[role="dialog"][aria-label="Search"]')
        await openSearch(page)
        const frame = await readFirstFrame(page)
        expect(frame).toMatchObject({ reducedMotion: true, animations: [], isAtRest: true })
        expect(frame.opacity).toBe('1')
    })
})

test('a package that fails is named under the results', async ({ page }) => {
    await startInAlpha(page)
    await openSearchOfAll(page)
    await page.keyboard.type('fail-alpha')
    await expect(row(page, 'Beta failure subtitle')).toBeVisible()
    const note = 'Could not search Search Alpha — results may be incomplete'
    await expect(palette(page).getByText(note)).toBeVisible()
})

test('a text with too many matches is no failure, and says what to do', async ({ page }) => {
    await startInAlpha(page)
    await openSearchOfAll(page)
    await page.keyboard.type('flood-alpha')
    await expect(row(page, 'Beta failure subtitle')).toBeVisible()
    const note = 'Too many matches in Search Alpha. Use more words, or rarer words.'
    await expect(palette(page).getByText(note)).toBeVisible()
    await expect(palette(page).getByText('Could not search')).toHaveCount(0)
})

test('says when there are no rows, more rows, or too many words', async ({ page }) => {
    await startInAlpha(page)
    await openSearch(page)
    await page.keyboard.type('zebra')
    await expect(palette(page).getByText('No results.')).toBeVisible()

    await field(page).fill('minutes')
    await expect(rows(page)).toHaveCount(20)
    await expect(palette(page).getByText('Search Alpha has more results.')).toBeVisible()
    await page.keyboard.press('ArrowUp')
    await expect(rows(page).last()).toHaveAttribute('aria-selected', 'true')
    // The list scrolls with the selection
    await expect(rows(page).last()).toBeInViewport({ ratio: 0.9 })

    await field(page).fill('word '.repeat(17))
    await expect(palette(page).getByText('Use 1 to 16 short words.')).toBeVisible()
    await expect(rows(page)).toHaveCount(0)
})

test('the next user sees no text and no rows of the last one', async ({ page }) => {
    await startInAlpha(page)
    await openSearch(page)
    await page.keyboard.type('onboarding')
    await expect(row(page, 'Alpha onboarding subtitle')).toBeVisible()
    await page.keyboard.press('Escape')
    await signOut(page)
    await signInWith(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
    await navigateToPackage(page, ALPHA)
    await openSearch(page)
    await expect(field(page)).toHaveValue('')
    await expect(rows(page)).toHaveCount(0)
})

test('the rail opens it with the mouse', async ({ page }) => {
    await startInAlpha(page)
    await page.getByTestId('nav-search').click()
    await expect(field(page)).toBeFocused()
    await expect(chip(page, ALPHA)).toBeVisible()
    await palette(page).getByRole('button', { name: 'Close', exact: true }).click()
    await expect(palette(page)).toHaveCount(0)
})

test.describe('on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true, isMobile: true })

    test('the More drawer opens the search, and a tap opens the record', async ({ page }) => {
        await login(page)
        await navigateToPackage(page, ALPHA)
        await openUserMenu(page)
        await page.getByTestId('nav-search').tap()
        await expect(page.getByTestId('more-drawer')).toHaveCount(0)
        await expect(field(page)).toBeFocused()
        await expect(palette(page)).toHaveCSS('width', `${PHONE.width}px`)
        await expect(palette(page)).toHaveCSS('height', `${PHONE.height}px`)
        await expect(palette(page).getByText('Esc close')).toHaveCount(0)

        const close = palette(page).getByRole('button', { name: 'Close', exact: true })
        const remove = palette(page).getByRole('button', { name: 'Remove Search Alpha' })
        for (const button of [close, remove]) {
            const { width, height } = await layoutSizeOf(button)
            expect(Math.min(width, height)).toBeGreaterThanOrEqual(44)
        }
        await remove.tap()
        await expect(chip(page, ALPHA)).toHaveCount(0)

        await page.keyboard.type('onboarding')
        await expect(row(page, 'Beta onboarding subtitle')).toBeVisible()
        await row(page, 'Alpha onboarding subtitle').tap()
        await expect(palette(page)).toHaveCount(0)
        await expect(page.getByTestId(`${ALPHA}-detail`)).toHaveText('alpha-1')
    })

    test('the close button closes it', async ({ page }) => {
        await login(page)
        await openUserMenu(page)
        await page.getByTestId('nav-search').tap()
        await palette(page).getByRole('button', { name: 'Close', exact: true }).tap()
        await expect(palette(page)).toHaveCount(0)
    })
})
