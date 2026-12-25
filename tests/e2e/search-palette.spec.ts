// The search of the app, over two fixture packages. The text of a search has its unit tests in `parse-query.test.ts`, and
// the order of the rows in `merge-rows.test.ts`. `core-alone/search.spec.ts` has the app with no package.
import type { Locator, Page, WebSocket } from '@playwright/test'
import { readFirstFrame, watchFirstFrame } from './first-frame-helpers'
import { endSessionsOf } from './harness/accounts'
import { expect, test } from './harness/test'
import {
    appShell,
    expectSignedInAs,
    layoutSizeOf,
    login,
    loginAs,
    navigateToPackage,
    openSettingsItem,
    openUserMenu,
    PHONE,
    signInWith,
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

test('the page of a row gets the focus, and not the row of the sidebar that had it', async ({
    page,
}) => {
    await startInAlpha(page)
    const all = page.getByTestId('searchalphastub-all')
    await all.focus()
    await openSearch(page)
    await page.keyboard.type('Onboarding checklist')
    await expect(row(page, 'Alpha onboarding subtitle')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(palette(page)).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'alpha-1', exact: true })).toBeFocused()
    await expect(all).toBeVisible()

    // With no other page, the row gets it back
    await all.focus()
    await openSearch(page)
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)
    await expect(all).toBeFocused()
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

/** Holds the code of the content of the search. Gives the function that lets it go. */
async function holdContent(page: Page): Promise<() => void> {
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
    return () => letGo()
}

test('a backspace before the code of the search has loaded removes the app', async ({ page }) => {
    const letGo = await holdContent(page)
    await startInAlpha(page)
    await page.keyboard.press('/')
    const early = page.getByLabel('Search across packages')
    await expect(early).toBeFocused()
    await expect(early).toHaveValue(`${ALPHA}: `)
    await page.keyboard.press('Backspace')
    await expect(early).toHaveValue('')
    await page.keyboard.type('onboarding')
    letGo()
    await expect(rows(page)).toHaveCount(2)
    await expect(chip(page, ALPHA)).toHaveCount(0)
})

test('keys that come before the code of the search has loaded are not lost', async ({ page }) => {
    const letGo = await holdContent(page)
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

/** Holds the answers of the server to the calls of `name`. Call it before the page loads the app. */
async function holdAnswers(page: Page, name: string) {
    let isHolding = false
    let held: (() => void)[] = []
    await page.routeWebSocket('**/ws', socket => {
        const server = socket.connectToServer()
        const calls = new Set<string>()
        socket.onMessage(message => {
            const frame = JSON.parse(String(message))
            if (frame.t === 'call' && frame.name === `${name}.search`) calls.add(frame.id)
            server.send(message)
        })
        server.onMessage(message => {
            const send = () => socket.send(message)
            const isAnswer = calls.size > 0 && calls.delete(JSON.parse(String(message)).id)
            if (isHolding && isAnswer) held.push(send)
            else send()
        })
    })
    return {
        start: () => {
            isHolding = true
        },
        arrived: () => expect.poll(() => held.length).toBeGreaterThan(0),
        release: () => {
            isHolding = false
            for (const send of held) send()
            held = []
        },
    }
}

/** Shows the rows of `roadmap`, and types a text whose rows do not come yet. */
async function typeNextText(page: Page) {
    const answers = await holdAnswers(page, ALPHA)
    await startInAlpha(page)
    await openSearch(page)
    await page.keyboard.type('roadmap')
    await expect(rows(page)).toHaveCount(2)
    answers.start()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('onboarding')
    return answers
}

test.describe('Enter before the rows of the new text', () => {
    test('opens the first row of the new text', async ({ page }) => {
        const answers = await typeNextText(page)
        await page.keyboard.press('Enter')
        await answers.arrived()
        // The rows of the last text stay in view, and none of them opens
        await expect(rows(page)).toHaveCount(2)
        answers.release()
        await expect(palette(page)).toHaveCount(0)
        await expect(page.getByTestId(`${ALPHA}-detail`)).toHaveText('alpha-1')
    })

    test('opens nothing after another key', async ({ page }) => {
        const answers = await typeNextText(page)
        await page.keyboard.press('Enter')
        await page.keyboard.press('ArrowDown')
        await answers.arrived()
        answers.release()
        await expect(row(page, 'Alpha onboarding subtitle')).toBeVisible()
        await expect(rows(page)).toHaveCount(1)
        await expect(page.getByTestId(`${ALPHA}-landing`)).toBeAttached()
        // The key is still good for the next Enter
        await page.keyboard.press('Enter')
        await expect(page.getByTestId(`${ALPHA}-detail`)).toHaveText('alpha-1')
    })

    test('opens nothing after Escape', async ({ page }) => {
        const answers = await typeNextText(page)
        await page.keyboard.press('Enter')
        await answers.arrived()
        await page.keyboard.press('Escape')
        answers.release()
        await expect(palette(page)).toHaveCount(0)
        await expect(page.getByTestId(`${ALPHA}-landing`)).toBeVisible()
    })

    test('a click opens the row that is in view', async ({ page }) => {
        const answers = await typeNextText(page)
        await answers.arrived()
        await row(page, 'Alpha planning subtitle').click()
        await expect(page.getByTestId(`${ALPHA}-detail`)).toHaveText('alpha-3')
    })
})

test.describe('Enter on a row that the user selected after the change of the text', () => {
    test('opens a row that an arrow selected', async ({ page }) => {
        await typeNextText(page)
        await page.keyboard.press('ArrowDown')
        const second = row(page, 'Alpha roadmap subtitle')
        await expect(second).toHaveAttribute('aria-selected', 'true')
        await page.keyboard.press('Enter')
        // The answer is still held
        await expect(page.getByTestId(`${ALPHA}-detail`)).toHaveText('alpha-2')
    })

    test('opens a row that the pointer moved to', async ({ page }) => {
        await typeNextText(page)
        const second = row(page, 'Alpha roadmap subtitle')
        await second.hover()
        await expect(second).toHaveAttribute('aria-selected', 'true')
        await page.keyboard.press('Enter')
        await expect(page.getByTestId(`${ALPHA}-detail`)).toHaveText('alpha-2')
    })

    test('waits when a pointer rests on a row', async ({ page }) => {
        const answers = await holdAnswers(page, ALPHA)
        await startInAlpha(page)
        await openSearch(page)
        await page.keyboard.type('roadmap')
        await row(page, 'Alpha roadmap subtitle').hover()
        answers.start()
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.type('onboarding')
        await answers.arrived()
        await page.keyboard.press('Enter')
        await expect(rows(page)).toHaveCount(2)
        answers.release()
        await expect(page.getByTestId(`${ALPHA}-detail`)).toHaveText('alpha-1')
    })

    test('a pointer that moves after a held Enter opens nothing by itself', async ({ page }) => {
        const answers = await typeNextText(page)
        await page.keyboard.press('Enter')
        await answers.arrived()
        const second = row(page, 'Alpha roadmap subtitle')
        await second.hover()
        await expect(second).toHaveAttribute('aria-selected', 'true')
        await expect(palette(page)).toBeVisible()
        answers.release()
        await expect(page.getByTestId(`${ALPHA}-detail`)).toHaveText('alpha-1')
    })
})

test('a new text does not send the last search again', async ({ page }) => {
    const sent: string[][] = []
    page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => {
            const { t, name, args } = JSON.parse(String(payload))
            if (t === 'call' && name === `${ALPHA}.search`) sent.push(args.include)
        })
    )
    await startInAlpha(page)
    await openSearch(page)
    await page.keyboard.type('roadmap')
    await expect(rows(page)).toHaveCount(2)
    await page.keyboard.press('ControlOrMeta+a')
    // Slower than one frame, so the page renders each letter
    await page.keyboard.type('onboarding', { delay: 20 })
    await expect(row(page, 'Alpha onboarding subtitle')).toBeVisible()
    expect(sent).toEqual([['roadmap'], ['onboarding']])
})

const liveNote = (page: Page, text: string) =>
    palette(page).locator('[aria-live="polite"]').getByText(text)

test('a screen reader gets a note only when each package answered', async ({ page }) => {
    const answers = await holdAnswers(page, BETA)
    await startInAlpha(page)
    await openSearchOfAll(page)
    answers.start()
    await page.keyboard.type('minutes')
    // Alpha answered
    await expect(rows(page)).toHaveCount(20)
    await answers.arrived()
    await expect(liveNote(page, 'has more results')).toHaveCount(0)
    answers.release()
    await expect(liveNote(page, 'has more results')).toBeVisible()
})

test('a screen reader does not get the failure of the last text again', async ({ page }) => {
    const answers = await holdAnswers(page, ALPHA)
    await startInAlpha(page)
    await openSearch(page)
    await page.keyboard.type('fail-alpha')
    await expect(liveNote(page, 'Could not search')).toBeVisible()
    answers.start()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('onboarding')
    await answers.arrived()
    await expect(liveNote(page, 'Could not search')).toHaveCount(0)
})

test('a screen reader gets the number of the results once for a search', async ({ page }) => {
    const answers = await holdAnswers(page, BETA)
    await startInAlpha(page)
    await openSearchOfAll(page)
    answers.start()
    await page.keyboard.type('onboarding')
    await expect(rows(page)).toHaveCount(1)
    await answers.arrived()
    const count = palette(page)
        .locator('[aria-live="polite"]')
        .getByText(/^\d+ results?$/)
    await expect(count).toHaveCount(0)
    answers.release()
    await expect(count).toHaveText('2 results')
})

interface Break {
    /** A text that only the file has: the names of the files say nothing. */
    texts: string[]
    /** What the page gets in place of the file. */
    how: 'no file' | 'a file that throws'
}

/** Breaks one file of the app until `heal`. Call it before the page loads the app. */
async function breakChunk(page: Page, { texts, how }: Break) {
    let isBroken = true
    await page.route('**/assets/chunk-*.js', async route => {
        const response = await route.fetch()
        const code = await response.text()
        const isIt = isBroken && texts.every(text => code.includes(text))
        if (!isIt) await route.fulfill({ response })
        else if (how === 'no file') await route.abort()
        else await route.fulfill({ response, body: 'throw new Error("The spec asked for it")' })
    })
    return {
        heal: () => {
            isBroken = false
        },
    }
}

const button = (page: Page, name: string) =>
    palette(page).getByRole('button', { name, exact: true })

test.describe('when a file does not load', () => {
    const CONTENT = [': scope to ']
    const ACTIONS = ['useSearchActions', ALPHA]

    async function reload(page: Page) {
        const loaded = page.waitForEvent('load')
        await button(page, 'Reload').click()
        await loaded
        await expect(page.getByTestId(`${ALPHA}-landing`)).toBeVisible()
    }

    test('the search says so, and loads the page again', async ({ page }) => {
        const chunk = await breakChunk(page, { texts: CONTENT, how: 'no file' })
        await startInAlpha(page)
        await openSearch(page)
        await expect(palette(page).getByText('The search did not load.')).toBeVisible()
        chunk.heal()
        await reload(page)
        await openSearch(page)
        await expect(chip(page, ALPHA)).toBeVisible()
    })

    test('a row that cannot open says so, and loads the page again', async ({ page }) => {
        const chunk = await breakChunk(page, { texts: ACTIONS, how: 'no file' })
        await startInAlpha(page)
        await openSearch(page)
        await page.keyboard.type('Onboarding checklist')
        await expect(rows(page)).toHaveCount(1)
        await page.keyboard.press('Enter')
        await expect(palette(page).getByText('Could not open this result.')).toBeVisible()
        chunk.heal()
        await reload(page)
        await openSearch(page)
        await page.keyboard.type('Onboarding checklist')
        await expect(rows(page)).toHaveCount(1)
        await page.keyboard.press('Enter')
        await expect(page.getByTestId(`${ALPHA}-detail`)).toHaveText('alpha-1')
    })

    // The browser keeps a file that threw, so only a load of the page can help
    for (const texts of [CONTENT, ACTIONS]) {
        test(`an error in the file with "${texts[0]}" loads the page again`, async ({ page }) => {
            const chunk = await breakChunk(page, { texts, how: 'a file that throws' })
            await startInAlpha(page)
            await openSearch(page)
            if (texts === ACTIONS) {
                await page.keyboard.type('Onboarding checklist')
                await expect(rows(page)).toHaveCount(1)
                await page.keyboard.press('Enter')
            }
            await expect(button(page, 'Reload')).toBeVisible()
            chunk.heal()
            await reload(page)
            await openSearch(page)
            await page.keyboard.type('Onboarding checklist')
            await expect(rows(page)).toHaveCount(1)
            await page.keyboard.press('Enter')
            await expect(page.getByTestId(`${ALPHA}-detail`)).toHaveText('alpha-1')
        })
    }
})

test('the search leaves out a hidden app, and goes away with the last one', async ({
    page,
    startSecondServer,
}) => {
    const called: string[] = []
    page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => {
            const { t, name } = JSON.parse(String(payload))
            if (t === 'call' && name.endsWith('.search')) called.push(name)
        })
    )
    // Of its own: the apps are hidden for all users
    const { url } = await startSecondServer()
    await login(page, { startAt: `${url}/a/settings` })
    await openSettingsItem(page, 'Apps')
    await page.getByRole('checkbox', { name: 'Search Alpha' }).click()
    await expect(page.getByTestId(`nav-${ALPHA}`)).toHaveCount(0)
    await page.getByTestId('nav-search').click()
    await page.keyboard.type(`${ALPHA}: onboarding`)
    await expect(field(page)).toHaveValue(`${ALPHA}: onboarding`)
    await expect(chip(page, ALPHA)).toHaveCount(0)
    await field(page).fill('onboarding')
    await expect(row(page, 'Beta onboarding subtitle')).toBeVisible()
    await expect(rows(page)).toHaveCount(1)
    expect(new Set(called)).toEqual(new Set([`${BETA}.search`]))
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)

    await page.getByRole('checkbox', { name: 'Search Beta' }).click()
    await expect(page.getByTestId('nav-search')).toHaveCount(0)
    await page.keyboard.press('/')
    // The next key shows that the page has done the one before
    await page.keyboard.press('Shift+?')
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
    await expect(palette(page)).toHaveCount(0)
})

// The end of the frame closes the search before the store resets, so the unit tests of the store and of
// `use-search-results.ts` have the two parts that this case cannot turn red.
test('the next user sees no text and no rows of the last one', async ({
    page,
    server,
    newMember,
}) => {
    const { id, email, password } = await newMember()
    await loginAs(page, email, password)
    await navigateToPackage(page, ALPHA)
    await openSearch(page)
    await page.keyboard.type('onboarding')
    await expect(row(page, 'Alpha onboarding subtitle')).toBeVisible()
    await endSessionsOf(server, id)
    await expect(page.getByTestId('identifier')).toBeVisible()
    await expect(palette(page)).toHaveCount(0)
    await signInWith(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)
    // Before the user menu, whose button an open search covers
    await expect(appShell(page)).toBeAttached()
    await expect(palette(page)).toHaveCount(0)
    await expectSignedInAs(page, TEST_COLLABORATOR_EMAIL)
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

    test('a note that comes at the end moves no row, and is read after the rows', async ({
        page,
    }) => {
        const answers = await holdAnswers(page, BETA)
        await login(page)
        await navigateToPackage(page, ALPHA)
        await openUserMenu(page)
        await page.getByTestId('nav-search').tap()
        await palette(page).getByRole('button', { name: 'Remove Search Alpha' }).tap()
        answers.start()
        await page.keyboard.type('minutes')
        await expect(rows(page)).toHaveCount(20)
        await answers.arrived()
        const topOf = async () => (await rows(page).first().boundingBox())?.y
        const before = await topOf()

        answers.release()
        const note = liveNote(page, 'has more results')
        await expect(note).toBeInViewport()
        expect(await topOf()).toBe(before)
        const list = palette(page).getByRole('listbox', { name: 'Results' })
        const isAfter = await note.evaluate(
            (element, before) =>
                before !== null &&
                (before.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
            await list.elementHandle()
        )
        expect(isAfter).toBe(true)
    })

    // A test browser has no soft keyboard, so the window gets the height that a keyboard leaves
    test('above a keyboard, the list scrolls, and its note stays below it', async ({ page }) => {
        await login(page)
        await navigateToPackage(page, ALPHA)
        await openUserMenu(page)
        await page.getByTestId('nav-search').tap()
        await expect(field(page)).toBeFocused()
        const height = 500
        await page.setViewportSize({ width: PHONE.width, height })
        await page.keyboard.type('minutes')
        await expect(rows(page)).toHaveCount(20)

        const list = palette(page).getByRole('listbox', { name: 'Results' })
        const note = liveNote(page, 'has more results')
        const edgesOf = (element: Locator) =>
            element.evaluate(node => {
                const { top, bottom } = node.getBoundingClientRect()
                return { top, bottom }
            })
        await expect(note).toBeInViewport({ ratio: 1 })
        expect((await edgesOf(note)).bottom).toBeCloseTo(height, 0)
        // Only the line of the note is between the two
        const gap = (await edgesOf(note)).top - (await edgesOf(list)).bottom
        expect(gap).toBeGreaterThanOrEqual(0)
        expect(gap).toBeLessThanOrEqual(2)

        const last = rows(page).last()
        await expect(last).not.toBeInViewport()
        await last.scrollIntoViewIfNeeded()
        await expect(last).toBeInViewport({ ratio: 0.9 })
        await expect(note).toBeInViewport({ ratio: 1 })
        await last.tap()
        await expect(palette(page)).toHaveCount(0)
        await expect(page.getByTestId(`${ALPHA}-detail`)).toBeVisible()
    })

    test('the close button closes it', async ({ page }) => {
        await login(page)
        await openUserMenu(page)
        await page.getByTestId('nav-search').tap()
        await palette(page).getByRole('button', { name: 'Close', exact: true }).tap()
        await expect(palette(page)).toHaveCount(0)
    })
})
