// The body of a help topic: its headings, shortcuts, tables, lists, pictures and links. No shipped topic has each of these
// cases, and a topic for a test would be in the help of each user. So the spec answers the request for the text of ONE
// topic, `servers`, with a Markdown text of its own. The title, the page and the drawer around it are the real ones. The
// last test reads a real topic with a picture.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { login, openSettingsItem, openUserMenu, PHONE, helpTopicLink as topicLink } from './helpers'

/** Only the text of the topic `servers` has it. */
const SERVERS_TEXT = 'The app can keep more than one server'
const OTHER_SERVER = 'https://pictures.example.com'
/** A picture that the server has. */
const PICTURE = '/app-icon.png'

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true })
const drawer = (page: Page, title: string) => page.getByRole('dialog', { name: title, exact: true })

/** Gives the topic `servers` this text. `images/picture.png` is a picture of the topic. */
async function serveTopic(page: Page, markdown: string): Promise<void> {
    const images = { 'images/picture.png': PICTURE }
    const body = `export const images = ${JSON.stringify(images)}
export default ${JSON.stringify(markdown)}`
    // The name of the file is a hash, so its text tells which one it is
    await page.route('**/assets/chunk-*.js', async route => {
        const response = await route.fetch()
        const isTopic = (await response.text()).includes(SERVERS_TEXT)
        await route.fulfill(isTopic ? { response, body } : { response })
    })
}

async function openHub(page: Page, isPhone = false): Promise<void> {
    if (isPhone) await openUserMenu(page)
    await page.getByTestId('nav-help').click()
}

/** Signs in and opens the page of the topic, which has this text. */
async function openTopic(page: Page, markdown: string, isPhone = false): Promise<void> {
    await login(page)
    await serveTopic(page, markdown)
    await openHub(page, isPhone)
    await topicLink(page, 'servers').click()
    await expect(heading(page, 'Servers')).toBeVisible()
}

async function boxOf(target: Locator) {
    await expect(target).toBeVisible()
    const box = await target.boundingBox()
    if (box === null) throw new Error('the element has no box')
    return box
}

/** The elements around the target that a person can scroll sideways, or whose content is cut at the side. */
const wideParents = (target: Locator): Promise<string[]> =>
    target.evaluate(element => {
        const wide: string[] = []
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
            if (parent.scrollWidth > parent.clientWidth) wide.push(parent.outerHTML.slice(0, 200))
        }
        return wide
    })

const HEADINGS = `# One

## Two

### Three

#### Four

##### Five

###### Six
`

test('a heading has its level', async ({ page }) => {
    await openTopic(page, HEADINGS)
    for (const [index, name] of ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].entries()) {
        const found = page.getByRole('heading', { name, exact: true, level: index + 1 })
        await expect(found).toBeVisible()
    }
})

const SHORTCUTS = `## Save with ⌘S

Press ⌘⇧P, or **press ⌥M**. In code, \`⌘K\` stays.

\`\`\`
⌘J in a block
\`\`\`

![The menu of ⌘L](${OTHER_SERVER}/menu.png)
`

test.describe('the names of the keys', () => {
    const setPlatform = (page: Page, platform: string) =>
        page.addInitScript(value => {
            Object.defineProperty(Navigator.prototype, 'platform', { get: () => value })
        }, platform)

    test('are Ctrl, Shift and Alt on a computer that is not from Apple, and not in code', async ({
        page,
    }) => {
        await setPlatform(page, 'Linux x86_64')
        await openTopic(page, SHORTCUTS)
        await expect(heading(page, 'Save with Ctrl+S')).toBeVisible()
        await expect(page.getByText('press Alt+M', { exact: true })).toBeVisible()
        await expect(page.getByText('The menu of Ctrl+L', { exact: true })).toBeVisible()
        const line = 'Press Ctrl+Shift+P, or press Alt+M. In code, ⌘K stays.'
        await expect(page.getByText(line, { exact: true })).toBeVisible()
        await expect(page.getByText('⌘J in a block', { exact: true })).toBeVisible()
    })

    test('stay on an Apple computer', async ({ page }) => {
        await setPlatform(page, 'MacIntel')
        await openTopic(page, SHORTCUTS)
        await expect(heading(page, 'Save with ⌘S')).toBeVisible()
        await expect(page.getByText('press ⌥M', { exact: true })).toBeVisible()
    })
})

const TABLES = `| Keys | Action |
|---|---|
| ⌘⌥⌫ | Remove the row and each line below it |

| Name | Kind | Size | Owner | Last change |
|---|---|---|---|---|
| Averylongfilenamewithnospaceinit.spreadsheet | Document | 12 | Collaborator | Yesterday |
`

for (const { layout, options, isPhone } of [
    { layout: 'in a wide window', options: {}, isPhone: false },
    { layout: 'on a phone', options: { viewport: PHONE }, isPhone: true },
]) {
    test.describe(layout, () => {
        test.use(options)

        test('a table does not scroll sideways', async ({ page }) => {
            await openTopic(page, TABLES, isPhone)
            for (const cell of ['Remove the row and each line below it', 'Yesterday']) {
                const last = page.getByText(cell, { exact: true })
                await expect(last).toBeInViewport({ ratio: 1 })
                expect(await wideParents(last)).toEqual([])
            }
        })

        test('a table in the drawer does not scroll sideways', async ({ page }) => {
            await login(page)
            await openSettingsItem(page, 'Servers')
            await serveTopic(page, TABLES)
            await page.getByRole('button', { name: 'Open help', exact: true }).click()
            const last = drawer(page, 'Servers').getByText('Yesterday', { exact: true })
            // The drawer comes in from the side. Until all of it is in the window, the layers around it are too wide
            await expect(drawer(page, 'Servers')).toBeInViewport({ ratio: 1 })
            await expect(last).toBeInViewport({ ratio: 1 })
            expect(await wideParents(last)).toEqual([])
        })
    })
}

const CODE = `Run this:

\`\`\`
curl -X POST https://cloud.example.com/api/shop/orders --header "Content-Type: application/json" --data '{"a":1}'
\`\`\`
`

test.describe('a long line of code on a phone', () => {
    test.use({ viewport: PHONE })

    test('scrolls in its block to its end, and the page does not scroll sideways', async ({
        page,
    }) => {
        await openTopic(page, CODE, true)
        const code = page.getByText('curl -X POST')
        await expect(code).toBeVisible()
        const isEndVisible = () =>
            code.evaluate(element => {
                const range = document.createRange()
                range.selectNodeContents(element)
                return range.getBoundingClientRect().right <= window.innerWidth
            })
        expect(await isEndVisible()).toBe(false)
        // Only the block
        expect(await wideParents(code)).toHaveLength(1)
        await code.hover({ position: { x: 20, y: 5 } })
        await page.mouse.wheel(2_000, 0)
        await expect.poll(isEndVisible).toBe(true)
        expect(await page.evaluate(() => document.documentElement.scrollLeft)).toBe(0)
    })
})

const LISTS = `1. first
2. second
3. third
4. fourth
5. fifth
6. sixth
7. seventh
8. eighth
9. ninth
10. tenth

A list with empty lines:

1. alpha

2. beta

3. gamma
`

test('each number of a list is on the line of its text', async ({ page }) => {
    await openTopic(page, LISTS)
    const items = page.getByTestId('marked-list-item')
    await expect(items).toHaveCount(13)
    const starts = new Set<number>()
    for (const [index, item] of (await items.all()).entries()) {
        const number = index < 10 ? index + 1 : index - 9
        const marker = item.getByTestId('marker-box')
        await expect(marker).toHaveText(`${number}.`)
        const text = await boxOf(item.getByText(/^[a-z]+$/))
        const mark = await boxOf(marker)
        // The middles: the box of the number has the height of the line, and the one of the text has the height of the font
        const middle = (box: typeof mark) => box.y + box.height / 2
        expect(Math.abs(middle(mark) - middle(text))).toBeLessThan(1)
        expect(mark.x + mark.width).toBeLessThanOrEqual(text.x + 1)
        if (index < 10) starts.add(Math.round(text.x))
    }
    // The number 10 is wider, and its text starts at the place of the others
    expect(starts.size).toBe(1)
})

const PICTURES = `![The mark of the app](images/picture.png)

![](images/picture.png)

![A chart of the sales](${OTHER_SERVER}/chart.png)

Above the picture.

![](${OTHER_SERVER}/no-text.png)

Below the picture.

![With spaces](<  ${OTHER_SERVER}/spaces.png>)

[![The shop](${OTHER_SERVER}/shop.png)](help://core:groups)

The end of the pictures.
`

test('a picture has its text, and one of another server shows only its text', async ({ page }) => {
    const refused: string[] = []
    page.on('console', message => {
        if (/Content Security Policy|pictures\.example/.test(message.text())) {
            refused.push(message.text())
        }
    })
    page.on('request', request => {
        if (request.url().startsWith(OTHER_SERVER)) refused.push(request.url())
    })
    await openTopic(page, PICTURES)
    await expect(page.getByRole('img', { name: 'The mark of the app', exact: true })).toBeVisible()
    const pictures = page.locator(`img[src$="${PICTURE}"]`)
    await expect(pictures).toHaveCount(2)
    // The second one has no text, so a screen reader does not find it
    await expect(page.locator('[aria-hidden="true"]').locator(pictures)).toHaveCount(1)

    await expect(page.getByText('A chart of the sales', { exact: true })).toBeVisible()
    await expect(page.getByRole('img', { name: 'A chart of the sales' })).toHaveCount(0)
    await expect(page.getByText('With spaces', { exact: true })).toBeVisible()
    await expect(page.locator(`[src*="${OTHER_SERVER}"]`)).toHaveCount(0)
    expect(await blockAfter(page.getByText('Above the picture.', { exact: true }))).toEqual({
        text: '',
        parts: 0,
        isLow: true,
        next: 'Below the picture.',
    })
    await link(page, 'The shop').click()
    await expect(drawer(page, 'Groups')).toBeVisible()
    expect(refused).toEqual([])
})

/** What shows in the block below the one of the target. */
const blockAfter = (target: Locator) =>
    target.evaluate(element => {
        let block = element
        while (block.nextElementSibling === null && block.parentElement) block = block.parentElement
        const after = block.nextElementSibling
        return {
            text: after?.textContent,
            parts: after?.querySelectorAll('img, svg, span, [role], [tabindex]').length,
            // Lower than a line of text
            isLow: (after?.getBoundingClientRect().height ?? Number.POSITIVE_INFINITY) < 15,
            next: after?.nextElementSibling?.textContent,
        }
    })

const CELLS = `| Picture | Kind |
|---|---|
| [![The shop](${OTHER_SERVER}/shop.png)](help://core:groups) | with a text |
| [![](${OTHER_SERVER}/no-text.png)](help://core:groups) | with no text |
| [A link](help://core:groups) | of words |
`

test('in a table, the text of a picture of another server is a link, and no text is no link', async ({
    page,
}) => {
    await openTopic(page, CELLS)
    const lookOf = (name: string) =>
        page.getByText(name, { exact: true }).evaluate(element => {
            const { color, fontSize } = getComputedStyle(element)
            return { color, fontSize }
        })
    await expect(link(page, 'The shop')).toBeVisible()
    expect(await lookOf('The shop')).toEqual(await lookOf('A link'))
    // The links of the frame are `a` elements
    await expect(page.locator('[role="link"]:not(a)')).toHaveText(['The shop', 'A link'])
})

const linksOf = (server: string) => `The [groups](help://core:groups) are a topic.

The [list of the topics](/a/help) is a page, and [the same list](${server}/a/help) too.

The [web page](https://www.example.com/news) is outside.

The [bad link](javascript:document.title='bad') does nothing.

The [file](/api/files/report.pdf) and the [invite](/a/accept-invite#token=abc) are for the server.
`

const PRESSES: { how: string; press: (target: Locator) => Promise<void> }[] = [
    { how: 'the mouse', press: target => target.click() },
    {
        how: 'Enter',
        press: async target => {
            await target.focus()
            await target.press('Enter')
        },
    },
]

for (const { how, press } of PRESSES) {
    test.describe(`with ${how}`, () => {
        test('a link opens its topic, and its page', async ({ page, server }) => {
            await openTopic(page, linksOf(server.url))
            await press(link(page, 'groups'))
            const groups = drawer(page, 'Groups')
            await expect(groups).toBeVisible()
            await page.keyboard.press('Escape')
            await expect(groups).toHaveCount(0)

            for (const name of ['list of the topics', 'the same list']) {
                await press(link(page, name))
                await topicLink(page, 'servers').click()
                await expect(heading(page, 'Servers')).toBeVisible()
            }
            expect(page.context().pages()).toHaveLength(1)
        })

        test('a picture that is a link opens its topic', async ({ page }) => {
            await openTopic(page, '[![The mark](images/picture.png)](help://core:groups)')
            await expect(page.locator(`img[src$="${PICTURE}"]`)).toBeAttached()
            await press(link(page, 'The mark'))
            await expect(drawer(page, 'Groups')).toBeVisible()
        })

        test('a link opens a new tab for another site, a file and a token', async ({
            page,
            context,
            server,
        }) => {
            const answer = { contentType: 'text/html', body: '<title>Outside</title>' }
            await context.route('https://www.example.com/**', route => route.fulfill(answer))
            await context.route('**/api/files/report.pdf', route => route.fulfill(answer))
            // The page of an invite can take the token out of its address
            await context.addInitScript(() => {
                Object.assign(window, { firstAddress: window.location.href })
            })
            await openTopic(page, linksOf(server.url))
            const address = page.url()
            const title = await page.title()

            // First, so that each later step proves that it opened nothing
            await press(link(page, 'bad link'))
            for (const [name, url] of [
                ['web page', 'https://www.example.com/news'],
                ['file', `${server.url}/api/files/report.pdf`],
                ['invite', `${server.url}/a/accept-invite#token=abc`],
            ]) {
                const opened = context.waitForEvent('page')
                await press(link(page, name))
                const tab = await opened
                // the address is the subject: the tab opens the address of the link
                await expect(tab).toHaveURL(new RegExp(`^${RegExp.escape(url.split('#')[0])}`))
                expect(await tab.evaluate(() => Reflect.get(window, 'firstAddress'))).toBe(url)
                await tab.close()
                // the address is the subject: the press leaves the topic where it is
                await expect(page).toHaveURL(address)
                await expect(heading(page, 'Servers')).toBeVisible()
            }
            expect(context.pages()).toHaveLength(1)
            expect(await page.title()).toBe(title)
        })
    })
}

test('a picture of a real topic loads', async ({ page }) => {
    await login(page)
    await openHub(page)
    await topicLink(page, 'themes').click()
    await expect(heading(page, 'Light and dark themes')).toBeVisible()
    const picture = page.locator('img[src*="themes-1"]')
    await expect(picture).toBeVisible()
    await expect
        .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
        .toBeGreaterThan(0)
    await expect(picture).not.toHaveAttribute('src', /^data:/)
})
