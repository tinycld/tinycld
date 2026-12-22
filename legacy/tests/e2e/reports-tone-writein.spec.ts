import fs from 'node:fs'
import { type Download, expect, type Locator, type Page, test } from '@playwright/test'
import { inStatement, login, skipWithoutReportsStub } from './helpers'
import { downloadReport } from './report-view-helpers'
import {
    addSale,
    addTeam,
    cellOf,
    openDrilled,
    openReportStub,
    pressToolbar,
    rowOf,
    setPeriod,
    uniqueName,
} from './reports-helpers'

/**
 * A cell tone, a view param that leaves columns out (showWhen), a write-in column,
 * and the natural order key (the formula function `natural`), on the
 * stub's published "Stub stock count" (register.go.txt `salesstub.stock_count`):
 * - params: `period` (a date range), `view` (Stock status `status`, the default;
 *   Count sheet `count`) and `order` (As text `text`, the default; Natural `natural`);
 * - columns: `customer` (the row label), `amount` (tone `warning` when the amount is
 *   below 0; shown when view is not `count`), `cost` (shown when view is not
 *   `count`) and `counted` ("Counted", a write-in column, shown when view is `count`);
 * - sort: the customer, or its natural key when order is `natural`;
 * - a mobile layout of 2 tracks: customer on line 1, amount and cost on line 2,
 *   counted on line 3.
 * The stub's published "Stub natural order" (register.go.txt `salesstub.natural_order`)
 * has a natural column (`customer`, `natural: true`) and a natural option list (the
 * `teams` param, `optionsFrom.natural: true`); its own sort is by amount.
 * The stub's published "Stub blank bin" (register.go.txt `salesstub.blank_bin`) has a
 * natural column `bin` with the blank text "No bin": the customer for a sale with a
 * quantity, NULL for a sale of quantity 0; its own sort is by amount; a mobile layout
 * of 2 tracks: customer on line 1, bin alone on line 2, amount on line 3.
 * The stub has no seed: each test adds its own team and sales through the stub's
 * screen, on days of March 2041, which no other spec uses.
 */

const TITLE = 'Stub stock count'
const NATURAL_TITLE = 'Stub natural order'
const BLANK_TITLE = 'Stub blank bin'
const FROM = '2041-03-01'
const TO = '2041-03-31'
const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 390, height: 844 }

/** Signs in, adds a team, and one sale for each customer on 12 March 2041. */
async function seedSales(
    page: Page,
    prefix: string,
    sales: { customer: string; amount: number; quantity?: number }[]
) {
    await login(page)
    await openReportStub(page)
    const team = uniqueName(`${prefix} team`)
    await addTeam(page, team)
    for (const sale of sales) {
        await addSale(page, { team, ...sale, cost: 100, day: '2041-03-12' })
    }
}

/** Opens the report `title` on March 2041 and waits for the row of `customer`. */
async function openOnPeriod(page: Page, customer: string, title = TITLE) {
    await page.setViewportSize(DESKTOP)
    await openDrilled(page, title)
    await setPeriod(page, FROM, TO)
    await expect(rowOf(page, customer)).toBeVisible()
}

/** The run the change of `param` to `value` starts. */
function runWith(page: Page, param: string, value: string) {
    return page.waitForResponse(
        response =>
            response.url().includes('/api/reports/run') &&
            response.request().postDataJSON()?.params?.[param] === value
    )
}

/** Sets a single choice param through its chip, and waits for the run it starts. */
async function chooseParam(page: Page, param: string, value: string) {
    const run = runWith(page, param, value)
    await page.getByTestId(`report-param-${param}`).click()
    await page.getByTestId(`report-filter-option-${value}`).click()
    const response = await run
    expect(response.status(), `the run with ${param} = ${value}`).toBe(200)
    await expect(page.getByTestId('report-updating')).toHaveCount(0)
}

async function fileBytes(download: Download): Promise<Buffer> {
    return fs.readFileSync(await download.path())
}

const yOf = async (locator: Locator) => (await locator.boundingBox())?.y ?? Number.NaN
const bottomOf = async (locator: Locator) => {
    const box = await locator.boundingBox()
    return box ? box.y + box.height : Number.NaN
}

test.describe('reports: report tone, count view and natural order', () => {
    test.skip(() => skipWithoutReportsStub(), 'needs the salesstub package')

    test('a row under the tone condition draws its cell in the warning tone, and the CSV has the words only', async ({
        page,
    }) => {
        const stem = uniqueName('Tone')
        const short = `${stem} short`
        const plenty = `${stem} plenty`
        await seedSales(page, 'Tone', [
            { customer: short, amount: -500 },
            { customer: plenty, amount: 700 },
        ])
        await openOnPeriod(page, short)

        const shortAmount = await cellOf(page, 'amount', short)
        const plentyAmount = await cellOf(page, 'amount', plenty)
        await expect(shortAmount.locator('.text-warning')).toHaveCount(1)
        await expect(plentyAmount.locator('.text-warning')).toHaveCount(0)
        // The tone is the amount column's own: the row's other cells keep theirs.
        await expect((await cellOf(page, 'cost', short)).locator('.text-warning')).toHaveCount(0)

        const download = await downloadReport(page, 'csv')
        const lines = (await fileBytes(download)).subarray(3).toString('utf8').split('\r\n')
        expect(lines[0].split(',')).toEqual(['Customer', 'Amount', 'Cost'])
        expect(lines.find(line => line.startsWith(`${short},`))?.split(',')).toEqual([
            short,
            '-5.00',
            '1.00',
        ])
        expect(lines.find(line => line.startsWith(`${plenty},`))?.split(',')).toEqual([
            plenty,
            '7.00',
            '1.00',
        ])
    })

    test('the count view leaves its columns out and shows the write-in column, on a desktop and a phone', async ({
        page,
    }) => {
        const stem = uniqueName('Count')
        const first = `${stem} first`
        const second = `${stem} second`
        await seedSales(page, 'Count', [
            { customer: first, amount: 300 },
            { customer: second, amount: 400 },
        ])
        await openOnPeriod(page, first)

        // A heading sort on a column the count view leaves out, set before the switch.
        await page.getByTestId('report-sort-amount').click()
        await expect.poll(() => new URL(page.url()).searchParams.get('s')).toBe('amount:asc')
        await chooseParam(page, 'view', 'count')
        await expect(page.getByTestId('report-error')).toHaveCount(0)
        await expect(page.getByTestId('report-heading-amount')).toHaveCount(0)
        await expect(page.getByTestId('report-heading-cost')).toHaveCount(0)
        await expect(page.getByTestId('report-heading-counted')).toHaveText('Counted')
        for (const customer of [first, second]) {
            await expect(await cellOf(page, 'counted', customer)).toHaveText('')
        }

        // Customize lists the run's own columns: the write-in one, not those left out.
        await pressToolbar(page, 'report-customize-open', 'Customize')
        await page.getByTestId('report-customize-section-columns').click()
        await expect(page.getByTestId('report-option-column-counted')).toBeVisible()
        await expect(page.getByTestId('report-option-column-amount')).toHaveCount(0)
        await page.getByTestId('report-customize-close').click()
        await expect(page.getByTestId('report-customize')).toHaveCount(0)

        const pdf = await fileBytes(await downloadReport(page, 'pdf'))
        expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')

        // On a phone the line of amount and cost is gone; the Counted line stays.
        await page.setViewportSize(PHONE)
        const customerHeading = page.getByTestId('report-heading-customer')
        const countedHeading = page.getByTestId('report-heading-counted')
        await expect(countedHeading).toBeVisible()
        await expect
            .poll(async () =>
                Math.abs((await yOf(countedHeading)) - (await bottomOf(customerHeading)))
            )
            .toBeLessThanOrEqual(2)
        await expect
            .poll(async () =>
                Math.abs(
                    (await bottomOf(page.getByTestId('report-heading-row'))) -
                        (await bottomOf(countedHeading))
                )
            )
            .toBeLessThanOrEqual(2)
        const labelText = (customer: string) =>
            rowOf(page, customer).getByText(customer, { exact: true })
        for (const customer of [first, second]) {
            const counted = await cellOf(page, 'counted', customer)
            await expect(counted).toBeVisible()
            await expect
                .poll(async () => (await yOf(counted)) >= (await bottomOf(labelText(customer))) - 1)
                .toBe(true)
        }
    })

    test('the natural order lists A-2 before A-10', async ({ page }) => {
        const stem = uniqueName('Natural')
        const ten = `${stem} A-10`
        const two = `${stem} A-2`
        await seedSales(page, 'Natural', [
            { customer: ten, amount: 100 },
            { customer: two, amount: 200 },
        ])
        await openOnPeriod(page, two)

        // As text, "A-10" sorts before "A-2".
        await expect
            .poll(async () => (await yOf(rowOf(page, ten))) < (await yOf(rowOf(page, two))))
            .toBe(true)
        await chooseParam(page, 'order', 'natural')
        await expect
            .poll(async () => (await yOf(rowOf(page, two))) < (await yOf(rowOf(page, ten))))
            .toBe(true)
    })

    // The rows are read as the test above reads them (yOf of each row).
    test('a sort from the heading of a natural column lists A-2 before A-10', async ({ page }) => {
        const stem = uniqueName('Heading')
        const ten = `${stem} A-10`
        const two = `${stem} A-2`
        // The report's own sort (amount) puts A-10 first.
        await seedSales(page, 'Heading', [
            { customer: ten, amount: 100 },
            { customer: two, amount: 200 },
        ])
        await openOnPeriod(page, two, NATURAL_TITLE)
        await expect
            .poll(async () => (await yOf(rowOf(page, ten))) < (await yOf(rowOf(page, two))))
            .toBe(true)

        const sorted = page.waitForResponse(
            response =>
                response.url().includes('/api/reports/run') &&
                response.request().postDataJSON()?.options?.sort?.[0]?.col === 'customer'
        )
        await page.getByTestId('report-sort-customer').click()
        expect((await sorted).status(), 'the run sorted by the customer').toBe(200)
        await expect.poll(() => new URL(page.url()).searchParams.get('s')).toBe('customer:asc')
        await expect(page.getByTestId('report-updating')).toHaveCount(0)
        await expect
            .poll(async () => (await yOf(rowOf(page, two))) < (await yOf(rowOf(page, ten))))
            .toBe(true)
    })

    // Each heading press copies the press of the test above: wait for the sorted run,
    // the URL's sort, then the end of "Updating…", before the rows are read.
    test('a blank bin shows its text and stays last after a heading sort in each direction', async ({
        page,
    }) => {
        const stem = uniqueName('Blank')
        const ten = `${stem} A-10`
        const two = `${stem} A-2`
        const none = `${stem} none`
        // The report's own sort (amount) puts the blank row first.
        await seedSales(page, 'Blank', [
            { customer: none, amount: 100, quantity: 0 },
            { customer: ten, amount: 200, quantity: 1 },
            { customer: two, amount: 300, quantity: 1 },
        ])
        await openOnPeriod(page, two, BLANK_TITLE)
        await expect(await cellOf(page, 'bin', none)).toHaveText('No bin')
        await expect(await cellOf(page, 'bin', ten)).toHaveText(ten)
        await expect
            .poll(async () => (await yOf(rowOf(page, none))) < (await yOf(rowOf(page, ten))))
            .toBe(true)

        const pressBin = async (dir: 'asc' | 'desc') => {
            const sorted = page.waitForResponse(response => {
                if (!response.url().includes('/api/reports/run')) return false
                const key = response.request().postDataJSON()?.options?.sort?.[0]
                return key?.col === 'bin' && (key.dir === 'desc') === (dir === 'desc')
            })
            await page.getByTestId('report-sort-bin').click()
            expect((await sorted).status(), `the run sorted by the bin, ${dir}`).toBe(200)
            await expect.poll(() => new URL(page.url()).searchParams.get('s')).toBe(`bin:${dir}`)
            await expect(page.getByTestId('report-updating')).toHaveCount(0)
        }

        await pressBin('asc')
        await expect
            .poll(async () => {
                const [a2, a10, blank] = await Promise.all(
                    [two, ten, none].map(c => yOf(rowOf(page, c)))
                )
                return a2 < a10 && a10 < blank
            }, 'A-2, then A-10, then No bin')
            .toBe(true)
        await expect(await cellOf(page, 'bin', none)).toHaveText('No bin')

        await pressBin('desc')
        await expect
            .poll(async () => {
                const [a10, a2, blank] = await Promise.all(
                    [ten, two, none].map(c => yOf(rowOf(page, c)))
                )
                return a10 < a2 && a2 < blank
            }, 'A-10, then A-2, then No bin')
            .toBe(true)
        await expect(await cellOf(page, 'bin', none)).toHaveText('No bin')

        // On a phone the stub's mobile layout puts Bin alone on line 2 (the wrapped row
        // lines, a different code path): the blank row keeps that line and its text, and
        // stays last. A resize changes no param, so no run starts.
        await page.setViewportSize(PHONE)
        await expect(page.getByTestId('report-heading-bin')).toBeVisible()
        await expect
            .poll(async () => {
                const [a10, a2, blank] = await Promise.all(
                    [ten, two, none].map(c => yOf(rowOf(page, c)))
                )
                return a10 < a2 && a2 < blank
            }, 'on a phone: A-10, then A-2, then No bin')
            .toBe(true)
        await expect(await cellOf(page, 'bin', two)).toHaveText(two)
        const blankBin = await cellOf(page, 'bin', none)
        await expect(blankBin).toHaveText('No bin')
        // The text sits on its own line, under the row's label.
        await expect
            .poll(
                async () =>
                    (await yOf(blankBin)) >=
                    (await bottomOf(rowOf(page, none).getByText(none, { exact: true }))) - 1
            )
            .toBe(true)
    })

    test('a natural option list shows A-2 before A-10', async ({ page }) => {
        const stem = uniqueName('Teams')
        const ten = `${stem} A-10`
        const two = `${stem} A-2`
        await login(page)
        await openReportStub(page)
        await addTeam(page, ten)
        await addTeam(page, two)
        await page.setViewportSize(DESKTOP)
        await openDrilled(page, NATURAL_TITLE)

        // The opening steps of chooseParamOption (report-view-helpers.ts), for a
        // param that is not set yet.
        await inStatement(page, 'report-add-filter').click()
        await page.getByTestId('report-add-filter-teams').click()
        const picker = page.getByTestId('report-filter-picker')
        await expect(picker).toBeVisible()
        await picker.getByTestId('report-filter-search').fill(stem)
        await expect(picker.locator('[data-testid^="report-filter-option-"]')).toHaveText([
            two,
            ten,
        ])
    })
})
