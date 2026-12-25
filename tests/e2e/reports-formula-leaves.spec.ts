import type { Page } from '@playwright/test'
import { expect, sharedMemberTest } from './report-fixtures'
import { cellOf } from './report-view-helpers'
import {
    addColumn,
    chooseOption,
    openReportsHub,
    SALES_SOURCE,
    seedStub,
    startReport,
    uniqueName,
} from './reports-helpers'

/**
 * The report formula leaves that read the report's asked values and the scales
 * the engine fixes: an asked value in a column (typed like any other number, so it
 * is shown as a number and is a pivot cell), whole cents, and yes or no. The member
 * of the file owns one sale. Teams are shared, so names are unique.
 */

const test = sharedMemberTest(async p => {
    const team = uniqueName('Leaf team')
    await seedStub(p, {
        teams: [{ name: team }],
        sales: [{ team, customer: 'Leafy', amount: 1500, cost: 0, quantity: 3, day: '2026-01-05' }],
    })
})

// Ask when run on a quantity condition makes the number param `quantity` (Quantity).
async function askQuantity(p: Page) {
    await p.getByTestId('report-builder-section-filter').click()
    await p.getByTestId('report-builder-filter-add-condition').click()
    await p
        .getByTestId('report-builder-picker')
        .getByTestId('report-builder-pick-field-quantity')
        .click()
    await chooseOption(p, 'report-builder-filter-0-op', 'gte')
    await p.getByTestId('report-builder-filter-0-ask').click()
}

test.describe('report formula leaves', () => {
    test('an asked value, whole cents and yes or no in columns', async ({ p }) => {
        await openReportsHub(p)
        await startReport(p, SALES_SOURCE)
        await addColumn(p, ['amount'])
        await askQuantity(p)

        // An asked number is a number column: Show as, and a pivot cell once totalled.
        await p.getByTestId('report-builder-add-formula').click()
        const asked = 'report-builder-column-2-formula'
        await chooseOption(p, `${asked}-root-part`, 'param')
        await expect(p.getByTestId(`${asked}-root-param`)).toHaveText('Quantity')
        await expect(p.getByTestId(`${asked}-summary`)).toHaveText('= {Quantity}')
        await expect(p.getByTestId('report-builder-column-2-format')).toBeVisible()
        await chooseOption(p, 'report-builder-column-2-aggregate', 'sum')
        await p.getByTestId('report-builder-section-pivot').click()
        await p.getByTestId('report-builder-pivot-on').click()
        await chooseOption(p, 'report-builder-pivot-cell', 'formula')
        await expect(p.getByTestId('report-builder-pivot-cell')).toContainText('Formula')
        await p.getByTestId('report-builder-pivot-on').click()

        // An amount divided by a number keeps whole cents: no places to pick.
        await p.getByTestId('report-builder-add-formula').click()
        const f = 'report-builder-column-3-formula'
        await chooseOption(p, `${f}-root-part`, 'if')
        await chooseOption(p, `${f}-0-yesno`, 'false')
        await chooseOption(p, `${f}-1-part`, 'div')
        await chooseOption(p, `${f}-1-0-part`, 'field')
        await chooseOption(p, `${f}-1-0-field`, 'amount')
        await p.getByTestId(`${f}-1-1-number`).fill('2')
        await expect(p.getByTestId(`${f}-1-cents`)).toHaveText('Whole cents')
        await expect(p.getByTestId(`${f}-1-places`)).toHaveCount(0)
        await expect(p.getByTestId(`${f}-summary`)).toHaveText('= if no then Amount ÷ 2 else empty')
        await expect(await cellOf(p, 'formula2', 'Leafy')).toBeEmpty()
        await chooseOption(p, `${f}-0-yesno`, 'true')
        await expect(p.getByTestId(`${f}-0-yesno`)).toHaveText('Yes')
        await expect(await cellOf(p, 'formula2', 'Leafy')).toHaveText('7.50')
    })
})
