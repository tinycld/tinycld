import type { Locator, Page } from '@playwright/test'
import { login, skipWithoutReportsStub, waitForTableFit } from './helpers'
import { expect, test } from './member-fixtures'
import {
    addColumn,
    cellOf,
    chooseOption,
    openDrilled,
    openReportsHub,
    pressToolbar,
    rowOf,
    SALES_SOURCE,
    saveNewReport,
    seedStub,
    setPeriod,
    startReport,
    uniqueName,
} from './reports-helpers'

/**
 * The words of a label's text, each with its client rects: a word split across lines
 * has two. White space ends a word, and so does a colon, which stays with the word
 * before it ("Subscriptions:" then "Design"). A zero-width space (U+200B) is a break
 * mark, not part of a word.
 */
function labelWords(label: Locator) {
    return label.evaluate(element => {
        const zeroWidthSpace = String.fromCharCode(0x200b)
        const wordPattern = new RegExp(`[^\\s:${zeroWidthSpace}]*:|[^\\s:${zeroWidthSpace}]+`, 'g')
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        const found: { word: string; rects: number; width: number; top: number; bottom: number }[] =
            []
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            for (const match of (node.textContent ?? '').matchAll(wordPattern)) {
                const range = document.createRange()
                range.setStart(node, match.index)
                range.setEnd(node, match.index + match[0].length)
                const rects = range.getClientRects()
                found.push({
                    word: match[0],
                    rects: rects.length,
                    width: rects[0]?.width ?? 0,
                    top: rects[0]?.top ?? 0,
                    bottom: rects[0]?.bottom ?? 0,
                })
            }
        }
        return { box: element.getBoundingClientRect().width, found }
    })
}

// One team with one open sale to `${customerPrefix} 00`: the only row of a wrap test.
async function seedOneSale(p: Page, teamPrefix: string, customerPrefix: string) {
    const team = uniqueName(teamPrefix)
    await seedStub(p, {
        teams: [{ name: team }],
        sales: [
            {
                team,
                customer: `${customerPrefix} 00`,
                amount: 12345,
                cost: 100,
                quantity: 1,
                day: '2026-01-05',
            },
        ],
    })
}

/**
 * Spec v4 column fit set in the builder: a figure is never cut, the report is one
 * line only from its one-line width, an arrangement is used only from its Use from
 * width, and a phone below both gets automatic lines.
 */
test.describe('report column fit', () => {
    test.skip(() => skipWithoutReportsStub(), 'needs the salesstub package')

    test('one line from 1040, a tablet arrangement from 600, automatic lines on a phone', async ({
        freshMember,
    }) => {
        const p = freshMember.page
        const team = uniqueName('Fit Team')
        await seedStub(p, {
            teams: [{ name: team }],
            sales: [
                {
                    team,
                    customer: 'Fitco 01',
                    amount: 12345,
                    cost: 100,
                    day: '2026-01-05',
                    status: 'paid',
                },
            ],
        })
        await openReportsHub(p)
        await startReport(p, SALES_SOURCE)
        await addColumn(p, ['amount'])
        // An amount is never cut and never wraps: it offers its narrowest width (which
        // only widens it) and Extra room, and no wrap settings.
        await expect(p.getByTestId('report-builder-column-1-fit-never-cut')).toBeVisible()
        await expect(p.getByTestId('report-builder-column-1-fit-min')).toBeVisible()
        await expect(p.getByTestId('report-builder-column-1-fit-min')).toContainText('Automatic')
        await expect(p.getByTestId('report-builder-column-1-fit-wrap')).toHaveCount(0)
        await expect(p.getByTestId('report-builder-column-1-fit-grow')).toContainText('None')
        // As the label column the amount takes a share of 1 (Normal), and None can be set.
        await p.getByTestId('report-builder-column-1-up').click()
        await expect(p.getByTestId('report-builder-column-0-fit-grow')).toContainText('Normal')
        await chooseOption(p, 'report-builder-column-0-fit-grow', '0')
        await expect(p.getByTestId('report-builder-column-0-fit-grow')).toContainText('None')
        await chooseOption(p, 'report-builder-column-0-fit-grow', '1')
        await p.getByTestId('report-builder-column-0-down').click()
        // The amount's narrowest width is taken, not refused.
        await chooseOption(p, 'report-builder-column-1-fit-min', '24')
        await expect(p.getByTestId('report-builder-column-1-fit-min')).toContainText('24 letters')
        await expect(p.getByTestId('report-builder-column-1-fit-problem')).toHaveCount(0)
        await chooseOption(p, 'report-builder-column-0-fit-min', '12')
        await expect(p.getByTestId('report-builder-column-0-fit-min')).toContainText('12 letters')
        await p.getByTestId('report-builder-section-arrange').click()
        await chooseOption(p, 'report-builder-arrange-one-line', '1040')
        await p.getByTestId('report-builder-arrange-width-tablet').click()
        await p.getByTestId('report-builder-arrange-on').click()
        await chooseOption(p, 'report-builder-arrange-use-from', '600')
        // Turning an arrangement on keeps the one-line width.
        await expect(p.getByTestId('report-builder-arrange-one-line')).toContainText('1040 px')
        await saveNewReport(p, uniqueName('Column fit'))

        // Rows on /a/reports are the window less the 64 px rail: 1216 and 960.
        await p.setViewportSize({ width: 1280, height: 800 })
        expect(await waitForTableFit(p)).toBe('one-line')
        // 24 letters hold the amount at about 206 px (about 105 px without the setting),
        // and its whole value shows.
        const amount = p.locator('[data-testid^="report-cell-amount-d:"]').first()
        await expect
            .poll(async () => (await amount.boundingBox())?.width ?? 0)
            .toBeGreaterThanOrEqual(200)
        await expect
            .poll(() =>
                amount
                    .locator('div[dir="auto"]')
                    .evaluate(element => element.scrollWidth - element.clientWidth)
            )
            .toBeLessThanOrEqual(0)
        await p.setViewportSize({ width: 1024, height: 800 })
        expect(await waitForTableFit(p)).toBe('tablet')
        // A phone has no rail: 390 is under both gates.
        await p.setViewportSize({ width: 390, height: 844 })
        expect(await waitForTableFit(p)).toBe('auto')
    })

    test('long text set to wrap takes two lines on a phone and one on a wide screen', async ({
        freshMember,
    }) => {
        const p = freshMember.page
        await seedOneSale(
            p,
            'Wrap Team',
            'Fitco Wholesale Partners of the Greater Northwest Region Cooperative'
        )
        await openReportsHub(p)
        await startReport(p, SALES_SOURCE)
        await addColumn(p, ['amount'])
        await chooseOption(p, 'report-builder-column-0-fit-wrap', '2')
        await saveNewReport(p, uniqueName('Wrap'))
        // The customer is the label of each detail row; its text is the row's first text.
        const label = p.locator('[data-testid^="report-row-d:"]').first().locator('div[dir="auto"]')
        const height = async () => (await label.boundingBox())?.height ?? 0

        await p.setViewportSize({ width: 1280, height: 800 })
        await waitForTableFit(p)
        // text-sm is 20 px a line.
        await expect.poll(height).toBeLessThan(26)
        // Two columns still fit one line on a phone (Σmin ≈ 230 < 375), so the label
        // wraps inside its one-line box (about 260 px of room for about 500 px of text).
        await p.setViewportSize({ width: 390, height: 844 })
        expect(await waitForTableFit(p)).toBe('one-line')
        await expect.poll(height).toBeGreaterThan(30)
        await expect.poll(height).toBeLessThan(46)
    })

    test('a wrapping column with a narrow least width never splits a word on a phone', async ({
        freshMember,
    }) => {
        const p = freshMember.page
        await seedOneSale(p, 'Word Team', 'Fitco Antidisestablishmentarianism Wholesale')
        await openReportsHub(p)
        await startReport(p, SALES_SOURCE)
        // Three figures are never cut and fill most of a phone's line, so the label
        // gets little more than its least width: six letters, much less than
        // "Antidisestablishmentarianism". The word is short enough that the label
        // still shares its line with the amount when a scrollbar gutter takes
        // 15 px of the 390 (375 px rows on Linux).
        await addColumn(p, ['amount'])
        await addColumn(p, ['cost'])
        await addColumn(p, ['quantity'])
        await chooseOption(p, 'report-builder-column-0-fit-wrap', '2')
        await chooseOption(p, 'report-builder-column-0-fit-min', '6')
        await saveNewReport(p, uniqueName('Word'))
        const label = p.locator('[data-testid^="report-row-d:"]').first().locator('div[dir="auto"]')

        await p.setViewportSize({ width: 390, height: 844 })
        expect(await waitForTableFit(p)).toBe('auto')
        await expect(label).toContainText('Wholesale')
        // The label shares line 1 with the amount, so it must wrap to fit.
        const amount = p
            .locator('[data-testid^="report-cell-amount-d:"]')
            .first()
            .locator('div[dir="auto"]')
        // On a shared line the amount sits beside the label (centred on it); on its
        // own line it starts below the label's bottom.
        const labelBox = await label.boundingBox()
        const amountBox = await amount.boundingBox()
        expect(amountBox?.y ?? Number.POSITIVE_INFINITY).toBeLessThan(
            (labelBox?.y ?? 0) + (labelBox?.height ?? 0)
        )
        const words = () => labelWords(label)
        await expect
            .poll(async () => (await words()).found.filter(w => w.rects !== 1).map(w => w.word))
            .toEqual([])
        const { box, found } = await words()
        // A word a few px wider than its line is clipped, as CSS does, never split.
        const overflowWrap = (element: Element) => getComputedStyle(element).overflowWrap
        expect(await label.evaluate(overflowWrap)).toBe('normal')
        // A cell's text (RowCell) takes the same style as the label's.
        expect(await amount.evaluate(overflowWrap)).toBe('normal')
        const widest = Math.max(...found.map(w => w.width))
        expect(box).toBeGreaterThanOrEqual(widest)
        // The label wraps: it is narrower than its whole text.
        expect(box).toBeLessThan(found.reduce((sum, w) => sum + w.width, 0))
    })

    test('a wrapping column set to break long words splits a word wider than its line on a phone and keeps its line', async ({
        freshMember,
    }) => {
        const p = freshMember.page
        // One 45-letter word (about 360 px) is wider than any line a phone gives
        // the label, so kept whole it would hold the label at that width.
        const word = 'Pneumonoultramicroscopicsilicovolcanoconiosis'
        await seedOneSale(p, 'Break Team', `Fitco ${word}`)
        await openReportsHub(p)
        await startReport(p, SALES_SOURCE)
        await addColumn(p, ['amount'])
        await addColumn(p, ['cost'])
        await addColumn(p, ['quantity'])
        await chooseOption(p, 'report-builder-column-0-fit-wrap', '2')
        await chooseOption(p, 'report-builder-column-0-fit-words', 'break')
        await expect(p.getByTestId('report-builder-column-0-fit-words')).toContainText(
            'Break long words'
        )
        await saveNewReport(p, uniqueName('Break'))
        const label = p.locator('[data-testid^="report-row-d:"]').first().locator('div[dir="auto"]')
        const amount = p
            .locator('[data-testid^="report-cell-amount-d:"]')
            .first()
            .locator('div[dir="auto"]')
        const sharesLine = async () => {
            const labelBox = await label.boundingBox()
            const amountBox = await amount.boundingBox()
            return (
                (amountBox?.y ?? Number.POSITIVE_INFINITY) <
                (labelBox?.y ?? 0) + (labelBox?.height ?? 0)
            )
        }
        const fits = () =>
            label.evaluate(element => ({
                overflowWrap: getComputedStyle(element).overflowWrap,
                // Nothing clipped or drawn past the label's box, nor the box past its cell.
                fitsItsBox: element.scrollWidth <= element.clientWidth,
                fitsItsCell:
                    element.getBoundingClientRect().width <=
                    (element.parentElement?.getBoundingClientRect().width ?? 0) + 0.5,
            }))
        const splitWords = async () =>
            (await labelWords(label)).found.filter(w => w.rects > 1).map(w => w.word)

        // A label, amount, cost and quantity do not fit one line on a phone, with
        // short words or long ones (the "never splits a word" test above): both
        // phones get the automatic lines, where the label shares line 1 with the
        // amount. Held at its 45-letter word, the label would take line 1 alone.
        for (const viewport of [
            { width: 390, height: 844 },
            { width: 375, height: 812 },
        ]) {
            await p.setViewportSize(viewport)
            expect(await waitForTableFit(p)).toBe('auto')
            await expect(label).toContainText(word.slice(0, 12))
            await expect.poll(sharesLine).toBe(true)
            await expect.poll(splitWords).toContain(word)
            expect(await fits()).toEqual({
                overflowWrap: 'anywhere',
                fitsItsBox: true,
                fitsItsCell: true,
            })
        }

        await p.setViewportSize({ width: 1280, height: 800 })
        await pressToolbar(p, 'report-edit-open', 'Edit report')
        await expect(p.getByTestId('report-builder-column-0-fit-words')).toContainText(
            'Break long words'
        )
    })

    test('a wrapping column breaks a path after its colon, which stays on the first line', async ({
        freshMember,
    }) => {
        const p = freshMember.page
        // "Antidisestablishment:Incomprehensibilities" (about 315 px) is wider than a
        // phone's label room; each of its two parts (about 160 px) is not.
        const prefix = 'Fitco Antidisestablishment:Incomprehensibilities'
        await seedOneSale(p, 'Colon Team', prefix)
        await openReportsHub(p)
        await startReport(p, SALES_SOURCE)
        await addColumn(p, ['amount'])
        await addColumn(p, ['cost'])
        await addColumn(p, ['quantity'])
        await chooseOption(p, 'report-builder-column-0-fit-wrap', '3')
        await chooseOption(p, 'report-builder-column-0-fit-min', '6')
        await saveNewReport(p, uniqueName('Colon'))
        const label = p.locator('[data-testid^="report-row-d:"]').first().locator('div[dir="auto"]')
        const amount = p
            .locator('[data-testid^="report-cell-amount-d:"]')
            .first()
            .locator('div[dir="auto"]')

        await p.setViewportSize({ width: 390, height: 844 })
        expect(await waitForTableFit(p)).toBe('auto')
        // A break mark after the colon does not change the name text matching finds.
        await expect(p.getByText(`${prefix} 00`, { exact: true })).toBeVisible()
        // The label's least width is its longest word up to the colon, so the label
        // shares line 1 with the amount.
        await expect
            .poll(async () => {
                const labelBox = await label.boundingBox()
                const amountBox = await amount.boundingBox()
                return (
                    (amountBox?.y ?? Number.POSITIVE_INFINITY) <
                    (labelBox?.y ?? 0) + (labelBox?.height ?? 0)
                )
            })
            .toBe(true)
        const lines = async () => {
            const { found } = await labelWords(label)
            const before = found.find(w => w.word === 'Antidisestablishment:')
            const after = found.find(w => w.word === 'Incomprehensibilities')
            return {
                splitWords: found.filter(w => w.rects !== 1).map(w => w.word),
                // The colon is drawn on the line of the word before it.
                colonWithWordBefore: before !== undefined && before.rects === 1,
                afterOnNextLine:
                    before !== undefined && after !== undefined && after.top >= before.bottom - 1,
            }
        }
        await expect
            .poll(lines)
            .toEqual({ splitWords: [], colonWithWordBefore: true, afterOnNextLine: true })
    })
})

/**
 * A cell maxWidth caps a column in one arrangement only, on the stub's published
 * "Stub cell cap" (register.go.txt `salesstub.cell_cap`): columns customer (the
 * label), team (the team's name, wrapping to 2 lines with an ellipsis) and amount;
 * one line from 1200 px; a desktop arrangement from 900 px, a tablet one from 600 px
 * whose Team cell has `maxWidth: "93px"`, and a phone one with Team on its own line.
 * Rows on /a/reports are the window less the 64 px rail: 1280 → 1216 (one line),
 * 1024 → 960 (desktop), 956 → 892 and 768 → about 704 (tablet); a phone has no rail.
 * Each test adds its own team and one sale on 12 May 2042, a month no other spec uses.
 */
const CELL_CAP_TITLE = 'Stub cell cap'
// The cap is the text room: the cell adds its 24 px of padding (column-measure CELL_PADDING).
const CAPPED_CELL = 93 + 24

/** Signs in, adds a team with a long name and one sale, and opens the report on May 2042. */
async function openCellCap(page: Page, prefix: string) {
    const named = uniqueName('Back stockroom top shelf by the loading door').split(' ')
    // A wrapping column never narrows under its longest word, so the unique tag is cut
    // into 4-character words, narrower than "stockroom" and the 93 px cap at any tag value.
    const tag = named.pop() ?? ''
    const team = [...named, ...(tag.match(/.{1,4}/g) ?? [])].join(' ')
    const customer = uniqueName(prefix)
    await login(page)
    await seedStub(page, {
        teams: [{ name: team }],
        sales: [{ team, customer, amount: 12345, cost: 100, day: '2042-05-12' }],
    })
    await page.setViewportSize({ width: 1280, height: 900 })
    await openDrilled(page, CELL_CAP_TITLE)
    await setPeriod(page, '2042-05-01', '2042-05-31')
    await expect(rowOf(page, customer)).toBeVisible()
    return { team, customer }
}

/**
 * The drawn width of the Team cell of `customer`'s row, whether its text is cut
 * (clipped past its box), and the cut cells and sideways scroll of the rest.
 */
async function teamFit(page: Page, customer: string, width: number) {
    const team = await cellOf(page, 'team', customer)
    const amount = await cellOf(page, 'amount', customer)
    const label = rowOf(page, customer).locator('div[dir="auto"]').first()
    const cut = (locator: Locator) =>
        locator.evaluate(
            el => el.scrollWidth > el.clientWidth + 0.5 || el.scrollHeight > el.clientHeight + 0.5
        )
    return {
        width: Math.round((await team.boundingBox())?.width ?? 0),
        teamCut: await cut(team.locator('div[dir="auto"]')),
        labelCut: await cut(label),
        amountCut: await cut(amount.locator('div[dir="auto"]')),
        scrollsSideways: (await page.evaluate(() => document.documentElement.scrollWidth)) > width,
    }
}

test.describe('reports: a cell maxWidth caps its column in one arrangement only', () => {
    test.skip(() => skipWithoutReportsStub(), 'needs the salesstub package')

    test('the tablet arrangement holds Team at its cell maxWidth at 956 and 768', async ({
        page,
    }) => {
        const { customer, team } = await openCellCap(page, 'Capco tablet')
        for (const size of [
            { width: 956, height: 800 },
            { width: 768, height: 1024 },
        ]) {
            await page.setViewportSize(size)
            expect(await waitForTableFit(page)).toBe('tablet')
            await expect(rowOf(page, customer)).toBeVisible()
            await expect
                .poll(
                    async () => {
                        const { width, ...rest } = await teamFit(page, customer, size.width)
                        return { isAtTheCap: Math.abs(width - CAPPED_CELL) <= 1, ...rest }
                    },
                    { message: `at ${size.width}` }
                )
                .toEqual({
                    isAtTheCap: true,
                    // The long name does not fit two lines of 93 px: the cap cuts it.
                    teamCut: true,
                    labelCut: false,
                    amountCut: false,
                    scrollsSideways: false,
                })
        }
        // The cut name is still the whole name in the cell's text.
        await expect((await cellOf(page, 'team', customer)).locator('div[dir="auto"]')).toHaveText(
            team
        )
    })

    test('Team keeps its whole name where the arrangement has no cap: 1280, 1024 and a phone', async ({
        page,
    }) => {
        const { customer } = await openCellCap(page, 'Capco whole')
        for (const [size, source] of [
            [{ width: 1280, height: 900 }, 'one-line'],
            [{ width: 1024, height: 800 }, 'desktop'],
            [{ width: 390, height: 844 }, 'mobile'],
        ] as const) {
            await page.setViewportSize(size)
            expect(await waitForTableFit(page)).toBe(source)
            await expect(rowOf(page, customer)).toBeVisible()
            await expect
                .poll(
                    async () => {
                        const { width, ...rest } = await teamFit(page, customer, size.width)
                        return { isWiderThanTheCap: width > CAPPED_CELL + 1, ...rest }
                    },
                    { message: `at ${size.width}` }
                )
                .toEqual({
                    isWiderThanTheCap: true,
                    teamCut: false,
                    labelCut: false,
                    amountCut: false,
                    scrollsSideways: false,
                })
        }
    })
})
