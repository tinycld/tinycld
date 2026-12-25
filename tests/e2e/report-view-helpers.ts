// Helpers of a spec that drives the view of a report. They name no source.
import type { Download, Locator, Page } from '@playwright/test'
import { expect } from './harness/test'

// A test id on the screen shown. A package that draws its screens in a stack keeps the earlier ones mounted, hidden,
// under it, with the same test ids.
function shownTestId(page: Page, testId: string): Locator {
    return page.getByTestId(testId).filter({ visible: true })
}

/**
 * A test id in the report on the screen itself, never in its drill panel: the panel draws its own chips, table, rows and
 * cells with the same ids. The preview of the builder is in the search too: on a phone its sheet draws outside the screen
 * of the report.
 */
export function inStatement(page: Page, testId: string): Locator {
    return page
        .locator('[data-testid="report-screen"], [data-testid="report-builder"]')
        .filter({ visible: true })
        .locator(`[data-testid="${testId}"]:not([data-testid="report-drill-panel"] *)`)
}

/**
 * Waits until the layout of the report table is fitted to the width that its rows have now (the `data-fit-width` of the
 * table is the width of its probe), and returns the rule that laid it out: 'one-line', 'desktop', 'tablet', 'mobile' or
 * 'auto'. Call it after each `setViewportSize`, before a read of the geometry of the table. With no scope it reads the
 * table of the report, not that of the drill panel.
 */
export async function waitForTableFit(page: Page, scope?: Locator): Promise<string> {
    const table = scope ? scope.getByTestId('report-table') : inStatement(page, 'report-table')
    let layout = ''
    await expect
        .poll(
            async () => {
                // `evaluateAll` does not wait for the table: a poll reads what is drawn now
                layout = await table.evaluateAll(tables => {
                    const [element] = tables
                    if (!(element instanceof HTMLElement)) return ''
                    const probe = element.querySelector<HTMLElement>(
                        '[data-testid="report-width-probe"]'
                    )
                    if (!probe || element.dataset.fitWidth === undefined) return ''
                    const drawn = probe.getBoundingClientRect().width
                    const isSettled = Math.abs(drawn - Number(element.dataset.fitWidth)) < 1
                    return isSettled ? (element.dataset.layout ?? '') : ''
                })
                return layout
            },
            { message: 'the report table fits its layout to the width its rows have' }
        )
        .not.toBe('')
    return layout
}

// True for a control in a fitted toolbar row: the `data-fit-width` of the row is its drawn width (a row still fitted to
// an earlier width has the old one), the row is drawn (to measure, it has an opacity of 0), and the control is inside the
// window with each item of its row inside the row.
function isInFittedRow(locator: Locator): Promise<boolean> {
    return locator.evaluateAll(elements =>
        elements.some(element => {
            const row = element.closest<HTMLElement>('[data-testid="toolbar-row"]')
            if (!row || row.dataset.fitWidth === undefined) return false
            const isCurrentFit =
                Math.abs(row.getBoundingClientRect().width - Number(row.dataset.fitWidth)) < 1
            if (!isCurrentFit) return false
            for (let node: Element | null = element; node; node = node.parentElement) {
                if (getComputedStyle(node).opacity === '0') return false
            }
            const box = element.getBoundingClientRect()
            const rowBox = row.getBoundingClientRect()
            const inWindow = box.width > 0 && box.left >= 0 && box.right <= window.innerWidth
            const rowFits = [...row.children].every(child => {
                const c = child.getBoundingClientRect()
                return c.left >= rowBox.left - 1 && c.right <= rowBox.right + 1
            })
            return inWindow && rowFits
        })
    )
}

/**
 * Where a toolbar action is: its own button in the fitted row, or in "More actions". The toolbar draws after the report
 * loads, and after a change of the width it fits its items again, so this waits for a fitted row first.
 */
async function toolbarBranch(page: Page, testId: string): Promise<'button' | 'more'> {
    const button = shownTestId(page, testId)
    const more = shownTestId(page, 'toolbar-more-button')
    // The branch is the one that the poll accepted: a second look could see a new fit
    const found: { branch: 'button' | 'more' | null } = { branch: null }
    const fitted = async () => {
        if (await isInFittedRow(button)) found.branch = 'button'
        else if ((await button.count()) === 0 && (await isInFittedRow(more))) found.branch = 'more'
        else found.branch = null
        return found.branch
    }
    await expect.poll(fitted).not.toBeNull()
    return found.branch === 'button' ? 'button' : 'more'
}

/** True when the fitted toolbar row shows "More actions". */
export async function toolbarHasMore(page: Page): Promise<boolean> {
    const more = shownTestId(page, 'toolbar-more-button')
    const items = page
        .locator('[data-testid="toolbar-row"] [data-testid^="toolbar-item-"]')
        .filter({ visible: true })
    const found: { hasMore: boolean | null } = { hasMore: null }
    const fitted = async () => {
        if (await isInFittedRow(more)) found.hasMore = true
        else if ((await more.count()) === 0 && (await isInFittedRow(items))) found.hasMore = false
        else found.hasMore = null
        return found.hasMore
    }
    await expect.poll(fitted).not.toBeNull()
    return found.hasMore === true
}

/** Presses a toolbar action, which is in "More actions" when the row is narrow. */
export async function pressToolbar(page: Page, testId: string, label: string) {
    if ((await toolbarBranch(page, testId)) === 'button') await shownTestId(page, testId).click()
    else {
        await shownTestId(page, 'toolbar-more-button').click()
        await page.getByRole('menuitem', { name: label }).click()
    }
}

export type ReportExportFormat = 'pdf' | 'xlsx' | 'csv'

/** Opens the menu with the export rows: that of the Export button, or "More actions", where the rows are entries. */
export async function openExportMenu(page: Page) {
    const branch = await toolbarBranch(page, 'report-export-open')
    await shownTestId(
        page,
        branch === 'button' ? 'report-export-open' : 'toolbar-more-button'
    ).click()
}

/** Downloads the report in `format` with the export menu. */
export async function downloadReport(page: Page, format: ReportExportFormat): Promise<Download> {
    await openExportMenu(page)
    const download = page.waitForEvent('download')
    await page.getByTestId(`report-export-${format}`).click()
    return download
}

// The table of the report itself, or the table inside `scope` (the drill panel)
function tableOf(page: Page, scope?: Locator): Locator {
    return scope ? scope.getByTestId('report-table') : inStatement(page, 'report-table')
}

/** The row whose label is `label` (the label of a group row is its toggle), in the report or in `scope`. */
export function rowOf(page: Page, label: string, scope?: Locator): Locator {
    return tableOf(page, scope)
        .locator('[data-testid^="report-row-"]')
        .filter({ has: page.getByText(label, { exact: true }) })
        .first()
}

/** The cell of `columnId` (not the first column) in the row whose label is `label`. */
export async function cellOf(
    page: Page,
    columnId: string,
    label: string,
    scope?: Locator
): Promise<Locator> {
    const labelCell = rowOf(page, label, scope)
    await expect(labelCell).toBeVisible()
    const testId = await labelCell.getAttribute('data-testid')
    if (!testId) throw new Error(`no row labelled ${label}`)
    return tableOf(page, scope).getByTestId(
        `report-cell-${columnId}-${testId.replace('report-row-', '')}`
    )
}

export interface ParamPick {
    /** How the picker opens: the chip of the param, or Add filter for a param that is not set. */
    from: 'chip' | 'add-filter'
    search?: string
    /** The labels of the options to tick (a choice of many) or to press (a choice of one). */
    labels?: string[]
    /** A group value whose "All <group>" row to press. */
    group?: string
}

/**
 * Opens the picker of a param, searches, picks options or a whole group, and applies. A choice of many has Apply. A choice
 * of one applies at the press of its option. The role of an option (a checkbox or a radio button) tells which one it is.
 */
export async function chooseParamOption(
    page: Page,
    paramId: string,
    pick: ParamPick,
    scope?: Locator
) {
    // The chip and Add filter are those of the view. The picker is one, on the page
    const own = (testId: string) => (scope ? scope.getByTestId(testId) : inStatement(page, testId))
    if (pick.from === 'chip') await own(`report-param-${paramId}`).click()
    else {
        await own('report-add-filter').click()
        await page.getByTestId(`report-add-filter-${paramId}`).click()
    }
    const picker = page.getByTestId('report-filter-picker')
    await expect(picker).toBeVisible()
    if (pick.search !== undefined)
        await picker.getByTestId('report-filter-search').fill(pick.search)
    // Only a choice of many picks whole groups
    let isMultiple = pick.group !== undefined
    // The value of the blank group is ''
    if (pick.group !== undefined) {
        await picker.getByTestId(`report-filter-group-${pick.group}`).click()
    }
    for (const label of pick.labels ?? []) {
        const option = picker
            .getByRole('checkbox', { name: label, exact: true })
            .or(picker.getByRole('radio', { name: label, exact: true }))
        await expect(option).toBeVisible()
        if ((await option.getAttribute('role')) === 'checkbox') isMultiple = true
        await option.click()
    }
    if (isMultiple) await picker.getByTestId('report-filter-apply').click()
    await expect(picker).toBeHidden()
}
