// Helpers of the specs of the reports. The sources and the shipped reports are those of the fixture package `salesstub`
// (`tests/fixtures/packages/salesstub/server/`): the sources `salesstub.sales` (customer, amount, cost, quantity,
// currency, day, booked, created, status, and a link to the team), `salesstub.teams` (name, region, and the sales of the
// team), `salesstub.activity` (sales and returns, with their kind), `salesstub.floors` (one row) and `salesstub.hosted`
// (the teams of one region, on the route of the package), all with the heading "Stub Sales Co".
import type { ElementHandle, Locator, Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { newUserId as newRowId } from './harness/accounts'
import { expect, type TestServer } from './harness/test'
import { login, navigateToPackage, TEST_USER_EMAIL } from './helpers'
import { chooseParamOption, inStatement, rowOf } from './report-view-helpers'

export const SALES_SOURCE = 'salesstub.sales'
export const TEAMS_SOURCE = 'salesstub.teams'
export const ACTIVITY_SOURCE = 'salesstub.activity'
export const FLOORS_SOURCE = 'salesstub.floors'
export const CALENDAR_YEAR_TITLE = 'Stub calendar year'
/** The header line of the calendar year: the floor of the seed. */
export const STUB_FLOOR_LINE = 'Stub floor: $1,234.56'
/** The report with its own empty text. No sale matches its filter. */
export const EMPTY_TEXT_TITLE = 'Stub empty text'
export const STUB_EMPTY_TEXT = 'No stub sales to show'
export const SHIPPED_TITLE = 'Stub larger side'
export const TEAM_TOTALS_TITLE = 'Stub team totals'
export const TEAM_BALANCE_TITLE = 'Stub team balance'
export const STUB_HEADING = 'Stub Sales Co'
/** Two reports with drills, and the report that they open. */
export const DRILLED_TITLE = 'Stub drilled sales'
export const DRILLED_PIVOT_TITLE = 'Stub drilled by month'
export const DRILL_TARGET_TITLE = 'Stub sales by team'
/** It has a date-time column, and its rows open the record panel of the package. */
export const ZONE_TITLE = 'Stub sales by time'

export const hubRow = (page: Page, title: string): Locator =>
    page
        .locator('[data-testid^="reports-hub-row-"]:not([data-testid*="-menu-"])')
        .filter({ has: page.getByText(title, { exact: true }) })

export const rowMenu = (page: Page, title: string): Locator =>
    hubRow(page, title).locator('[data-testid^="reports-hub-row-menu-"]')

export const hubAction = (page: Page, id: string): Locator =>
    page.getByTestId(`reports-hub-action-${id}`)

let counter = 0

/** A title or a name that no other test of the worker uses. */
export function uniqueName(prefix: string): string {
    counter += 1
    return `${prefix} ${process.env.TEST_WORKER_INDEX ?? '0'}-${Date.now().toString(36)}-${counter}`
}

type Row = Record<string, unknown>

// Writes from Node and with a session of its own, so no page changes. The seeded owner writes, unless `email` names another.
async function insertAs(
    server: TestServer,
    writes: (writer: string) => { collection: string; row: Row }[],
    email = TEST_USER_EMAIL
): Promise<void> {
    const writer = await server.signInAs(email)
    const ops = writes(writer.id).map(write => ({ op: 'insert', ...write }))
    // The server limits the size of one body
    const size = 50
    for (let start = 0; start < ops.length; start += size) {
        // raw write: a setup of reports and shares that a test is not about. The builder makes one report at a time,
        // and none of a source that does not exist
        const response = await writer.fetch('/api/ferrobase/v1/records/write', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': newRowId() },
            body: JSON.stringify({ ops: ops.slice(start, start + size) }),
        })
        if (!response.ok) throw new Error(`the server refused the rows: ${await response.text()}`)
    }
}

const reportRow = (input: {
    id: string
    owner: string
    title: string
    description?: string
    source?: string
    /** The field of the one column. A report of a real source takes a field of that source, or it is broken. */
    field?: string
    params?: readonly unknown[]
    /** Only the rows with this text in the field. The list draws only the rows near the view, and other specs make rows. */
    contains?: string
}) => {
    const { source = 'widgets.orders', field = 'name', params, contains, ...row } = input
    const path = [{ field }]
    const columns = [{ id: 'name', path }]
    const filter =
        contains === undefined
            ? undefined
            : { op: 'contains', args: [{ path }, { value: contains }] }
    return {
        collection: 'core/reports',
        row: { ...row, spec: { version: 4, source, columns, params, filter } },
    }
}

/**
 * Ships the reports of the packages and checks the saved ones, and waits for it. The server does it at the first look at
 * the reports, also of reports that a spec made before: each report of `seedReports` has a source that no package has, so
 * call this before it, or the report gets the mark "broken" at a time that the spec does not know.
 */
export async function buildReports(server: TestServer): Promise<void> {
    const user = await server.signInAs(TEST_USER_EMAIL)
    const response = await user.fetch('/api/core/reports/sources')
    if (!response.ok) throw new Error(`the server gave no sources: ${await response.text()}`)
    await server.jobs.idle()
}

/**
 * Makes reports, as their owner and under the rules. A spec seeds them this way because the app has no screen that makes
 * a report yet: these tests are of the list and of sharing, and cover no write of a new report. It returns the ids.
 */
export async function seedReports(
    server: TestServer,
    reports: readonly {
        title: string
        source?: string
        description?: string
        field?: string
        params?: readonly unknown[]
        contains?: string
    }[],
    email?: string
): Promise<string[]> {
    const rows = reports.map(report => ({ id: newRowId(), ...report }))
    await insertAs(server, owner => rows.map(row => reportRow({ ...row, owner })), email)
    return rows.map(row => row.id)
}

/** A share of a report with a person or a group, written by the seeded owner or by `email`. It returns the id of the share. */
export async function seedShares(
    server: TestServer,
    shares: readonly ({ report: string; role: 'viewer' | 'editor' } & (
        | { user: string }
        | { group_id: string }
    ))[],
    email?: string
): Promise<string[]> {
    const rows = shares.map(share => ({ id: newRowId(), ...share }))
    await insertAs(
        server,
        () => rows.map(row => ({ collection: 'core/report_shares', row })),
        email
    )
    return rows.map(row => row.id)
}

/** Makes a group with one person, and returns its id. The screen of the groups has its own spec. */
export async function seedGroup(server: TestServer, name: string, member: string): Promise<string> {
    const group = newRowId()
    await insertAs(server, () => [
        { collection: 'user_groups', row: { id: group, name } },
        { collection: 'group_members', row: { id: newRowId(), group_id: group, user: member } },
    ])
    return group
}

/** The shipped reports belong to the first owner of the seed. */
export const loginAsShippedOwner = (page: Page, options?: Parameters<typeof login>[1]) =>
    login(page, options)

export async function openReportStub(page: Page) {
    await navigateToPackage(page, 'salesstub', { waitFor: page.getByTestId('salesstub-landing') })
}

/**
 * Opens the hub of the reports with all its tabs. The navigation of core has no entry for the hub: the screen of the
 * package has the link. Call it at the default viewport, and then set the size of a phone.
 */
export async function openReportsHub(page: Page) {
    await openReportStub(page)
    await page.getByTestId('salesstub-open-reports').click()
    await expect(page.getByTestId('reports-hub-heading')).toBeVisible()
}

/** Opens a published report from the hub. */
export async function openDrilled(page: Page, title: string) {
    await openReportsHub(page)
    await page.getByTestId('reports-hub-tab-published').click()
    await hubRow(page, title).click()
    await expect(inStatement(page, 'report-title')).toHaveText(title)
}

/**
 * Sets a Custom period on the period chip of the report, or of `scope` (the drill panel, whose keys of the address have
 * the prefix `d.`), and closes its popover.
 */
export async function setPeriod(page: Page, from: string, to: string, scope?: Locator) {
    const chip = scope
        ? scope.getByTestId('report-param-period')
        : inStatement(page, 'report-param-period')
    await chip.click()
    await page.getByTestId('report-period-preset-custom').click()
    await page.getByTestId('report-period-from').fill(from)
    await page.getByTestId('report-period-to').fill(to)
    const key = scope ? 'd.p-period' : 'p-period'
    await expect.poll(() => new URL(page.url()).searchParams.get(key)).toBe(`${from}..${to}`)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('report-period-popover')).toHaveCount(0)
}

/** The panel with the report that a figure drills into. */
export const drillPanel = (page: Page): Locator => page.getByTestId('report-drill-panel')

/** The record that a row opens beside the report. */
export const recordPanel = (page: Page): Locator => page.getByTestId('report-record-panel')

const REGION_LABELS = { north: 'North', south: 'South', east: 'East', none: 'No region' } as const

export async function addTeam(
    page: Page,
    name: string,
    region: keyof typeof REGION_LABELS = 'north'
) {
    await page.getByTestId('salesstub-team-name').fill(name)
    // The radio buttons of the team form are the first ones on the screen
    await page.getByRole('radio', { name: REGION_LABELS[region], exact: true }).first().click()
    await page.getByTestId('salesstub-team-create').click()
    await expect(page.getByTestId('salesstub-team-saved')).toHaveText(`Saved ${name}`)
}

export interface StubSale {
    team: string
    customer: string
    /** Cents. */
    amount: number
    cost: number
    quantity?: number
    day: string
    status?: 'open' | 'paid'
}

export async function addSale(page: Page, sale: StubSale) {
    await page.getByTestId('salesstub-sale-team').click()
    await page.getByRole('menuitem', { name: sale.team, exact: true }).click()
    await page.getByTestId('salesstub-sale-customer').fill(sale.customer)
    await page.getByTestId('salesstub-sale-amount').fill(String(sale.amount))
    await page.getByTestId('salesstub-sale-cost').fill(String(sale.cost))
    await page.getByTestId('salesstub-sale-quantity').fill(String(sale.quantity ?? 0))
    await page.getByTestId('salesstub-sale-day').fill(sale.day)
    await page
        .getByRole('radio', { name: sale.status === 'paid' ? 'Paid' : 'Open', exact: true })
        .click()
    await page.getByTestId('salesstub-sale-create').click()
    await expect(page.getByTestId('salesstub-sale-saved')).toHaveText(`Saved ${sale.customer}`)
}

export interface StubReturn {
    team: string
    customer: string
    /** Cents. */
    amount: number
    day: string
}

export async function addReturn(page: Page, ret: StubReturn) {
    await page.getByTestId('salesstub-return-team').click()
    await page.getByRole('menuitem', { name: ret.team, exact: true }).click()
    await page.getByTestId('salesstub-return-customer').fill(ret.customer)
    await page.getByTestId('salesstub-return-amount').fill(String(ret.amount))
    await page.getByTestId('salesstub-return-day').fill(ret.day)
    await page.getByTestId('salesstub-return-create').click()
    await expect(page.getByTestId('salesstub-return-saved')).toHaveText(`Saved ${ret.customer}`)
}

export interface StubTeam {
    name: string
    region?: keyof typeof REGION_LABELS
}

export interface StubData {
    teams?: StubTeam[]
    sales?: StubSale[]
    returns?: StubReturn[]
}

/**
 * Saves teams, sales and returns in one save with the "Data set" form, in this order. Use it for the data of a spec: a
 * round of the single forms for each row takes most of its time. A sale or a return can name a team of the set or a saved
 * one. It opens the screen of the package first when the page is not on it.
 */
export async function seedStub(page: Page, data: StubData) {
    if ((await page.getByTestId('salesstub-landing').count()) === 0) await openReportStub(page)
    const label = uniqueName('set')
    const json = JSON.stringify({
        label,
        // The form has '' for a team with no region
        teams: (data.teams ?? []).map(({ name, region = 'north' }) => ({
            name,
            region: region === 'none' ? '' : region,
        })),
        sales: (data.sales ?? []).map(sale => ({ quantity: 0, status: 'open', ...sale })),
        returns: data.returns ?? [],
    })
    await page.getByTestId('salesstub-data-json').fill(json)
    await page.getByTestId('salesstub-data-create').click()
    await expect(page.getByTestId('salesstub-data-saved')).toHaveText(`Saved ${label}`)
}

export interface StubSales {
    team: string
    /** The customers are `<customerPrefix> 00`, `<customerPrefix> 01`, … */
    customerPrefix: string
    count: number
    /** The day of the first sale. Each next sale is one day later. */
    firstDay: string
    /** The amount of the first sale. Each next amount is one more. */
    firstAmount: number
    cost: number
    quantity: number
}

/** Adds `count` open sales in one save with the "Many sales" form. */
export async function addSales(page: Page, sales: StubSales) {
    await page.getByTestId('salesstub-sales-team').click()
    await page.getByRole('menuitem', { name: sales.team, exact: true }).click()
    await page.getByTestId('salesstub-sales-prefix').fill(sales.customerPrefix)
    await page.getByTestId('salesstub-sales-count').fill(String(sales.count))
    await page.getByTestId('salesstub-sales-first-day').fill(sales.firstDay)
    await page.getByTestId('salesstub-sales-first-amount').fill(String(sales.firstAmount))
    await page.getByTestId('salesstub-sales-cost').fill(String(sales.cost))
    await page.getByTestId('salesstub-sales-quantity').fill(String(sales.quantity))
    await page.getByTestId('salesstub-sales-create').click()
    await expect(page.getByTestId('salesstub-sales-saved')).toHaveText(`Saved ${sales.count} sales`)
}

/** Opens the new-report dialog, picks a source, and waits for the builder. */
export async function startReport(page: Page, sourceKey: string) {
    await page.getByTestId('reports-hub-new').click()
    await page.getByTestId(`reports-new-source-${sourceKey}`).click()
    await expect(page.getByTestId('report-builder')).toBeVisible()
}

/**
 * Adds a column with the picker: the keys of links, and then the key of a field. `mode` answers the choice of the last
 * link, when it goes to many. The links before it go to one.
 */
export async function addColumn(page: Page, keys: string[], mode?: 'total' | 'nest') {
    await page.getByTestId('report-builder-add-column').click()
    const picker = page.getByTestId('report-builder-picker')
    const links = keys.slice(0, -1)
    for (const [i, key] of links.entries()) {
        await picker.getByTestId(`report-builder-pick-link-${key}`).click()
        if (mode && i === links.length - 1) {
            await picker.getByTestId(`report-builder-pick-${mode}`).click()
        }
    }
    await picker.getByTestId(`report-builder-pick-field-${keys.at(-1)}`).click()
    await expect(picker).toBeHidden()
}

/** Holds each run of a report of the package until the returned function runs. */
export async function holdRuns(page: Page): Promise<() => void> {
    let release = () => {}
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    await page.route('**/api/salesstub/reports/run', async route => {
        await held
        await route.continue()
    })
    return release
}

/** The element that scrolls the list of a report: the nearest one above the row with a vertical scroll. */
export async function listScroller(row: Locator): Promise<ElementHandle<HTMLElement>> {
    return row.evaluateHandle(element => {
        let scroller = element.parentElement
        while (scroller && getComputedStyle(scroller).overflowY !== 'auto') {
            scroller = scroller.parentElement
        }
        if (!scroller) throw new Error('the row has no vertical scroller')
        return scroller
    })
}

/** Scrolls the list of a report so the top of the row is `below` px under the top of the list. */
export async function scrollRowTo(row: Locator, below = 0) {
    const scroller = await listScroller(row)
    await row.evaluate(
        (element, { list, offset }) => {
            const top = element.getBoundingClientRect().top - list.getBoundingClientRect().top
            list.scrollTop += top - offset
        },
        { list: scroller, offset: below }
    )
}

/** Opens "Stub team balance", which is not published. Sign in with `loginAsShippedOwner` first. */
export async function openTeamBalance(page: Page) {
    await openReportsHub(page)
    await page.getByTestId('reports-hub-tab-mine').click()
    await hubRow(page, TEAM_BALANCE_TITLE).click()
    await expect(page.getByTestId('report-title')).toHaveText(TEAM_BALANCE_TITLE)
}

export async function showTeams(page: Page, search: string, teams: string[]) {
    await chooseParamOption(page, 'teams', { from: 'add-filter', search, labels: teams })
}

/**
 * The ids of the rows in the order of the screen, from one look. A row that is drawn two times is there two times. A
 * sticky copy has its own test id and is not there.
 */
export function rowIds(page: Page) {
    return page
        .getByTestId('report-table')
        .evaluate(table =>
            [...table.querySelectorAll('[data-testid^="report-row-"]')].map(
                el => el.getAttribute('data-testid')?.replace('report-row-', '') ?? ''
            )
        )
}

export function detailLabels(page: Page) {
    return page.getByTestId('report-table').locator('[data-testid^="report-row-d:"]')
}

// The page size of the client (RUN_PAGE_SIZE) and the most of the server, which a fold run asks for while it looks for
// the group in view
export const USUAL_PAGE = 200
export const MAX_PAGE = 1000

/**
 * A run request as the client sent it, before the route of openPagedTeams shrinks its page. `expandAll` is the fold that
 * the request asked for, so a test can tell an Expand all from a live run of an earlier fold.
 */
export type SentRun = { cursor?: string; limit?: number; expandAll: boolean }

export interface PagedTeamsOptions {
    /** A year that no other test uses: the report then shows the sales of this test only. */
    year: number
    /** Teams of one sale each, after the two teams of six. */
    smallTeams?: number
    /** A next page (a request with a cursor) waits for it. */
    nextPages?: Promise<void>
    /** Team n's sales start at baseAmount × n cents and go up a cent each (default 100). */
    baseAmount?: number
    /** The rows that a page holds once the route shrinks the sizes of the client. */
    pageRows?: number
    /** Refuses (400) the first next page of the run of the year, once. */
    refuseFirstNextPage?: boolean
    /**
     * The window height that the report opens at (default 1600, which draws every row of two teams). A short window
     * loads no next page until the reader scrolls.
     */
    height?: number
}

const CURSOR_REFUSAL = {
    status: 400,
    json: { error: { code: 'invalid_report', message: 'The page cursor is not valid.' } },
}

/**
 * Signs in as the owner of the shipped reports, saves two teams of six sales each (team A first) and `smallTeams` more
 * teams of one sale each, and opens "Stub team balance" on their year, in pages of `pageRows` rows. A page counts group,
 * opening, detail and subtotal rows, so team A alone is 9 rows and a small team 4.
 */
export async function openPagedTeams(page: Page, prefix: string, opts: PagedTeamsOptions) {
    const { year, smallTeams = 0, nextPages, baseAmount = 100, pageRows = 5, height = 1600 } = opts
    let isRefusing = opts.refuseFirstNextPage === true
    await loginAsShippedOwner(page)
    const stem = uniqueName(prefix)
    const letters = 'ABCDEFGH'.slice(0, 2 + smallTeams)
    const teams = [...letters].map(letter => `${stem} ${letter}`)
    // The first two teams have six sales, from 1 February, a day apart and a cent up each; the others have one
    const sales = teams.flatMap((team, i) =>
        Array.from({ length: i < 2 ? 6 : 1 }, (_, n) => ({
            team,
            customer: `${stem}${letters[i]} ${String(n).padStart(2, '0')}`,
            amount: baseAmount * (i + 1) + n,
            cost: 0,
            quantity: 1,
            day: `${year}-02-${String(n + 1).padStart(2, '0')}`,
        }))
    )
    await seedStub(page, { teams: teams.map(name => ({ name })), sales })
    const cursors: string[] = []
    const sent: SentRun[] = []
    // Only the run of the year: the first run of the report has the default period
    const isYearRun = (body: { params?: { period?: unknown } }) =>
        JSON.stringify(body.params?.period ?? '').includes(String(year))
    await page.route('**/api/salesstub/reports/run', async route => {
        const body = route.request().postDataJSON()
        const cursor: string | undefined = body.options?.cursor
        sent.push({
            cursor,
            limit: body.options?.limit,
            expandAll: body.options?.expandAll === true,
        })
        if (cursor && isRefusing && isYearRun(body)) {
            isRefusing = false
            await route.fulfill(CURSOR_REFUSAL)
            return
        }
        if (cursor && nextPages) await nextPages
        if (cursor && isYearRun(body)) cursors.push(cursor)
        // The page sizes of the client become pageRows. A fold run asks for max(200, the rows in view), which is 200
        // here, and then for the most of the server, so it also gets pages of pageRows and joins them.
        const asked = body.options?.limit
        const limit = asked === USUAL_PAGE || asked === MAX_PAGE ? pageRows : asked
        await route.continue({
            postData: JSON.stringify({ ...body, options: { ...body.options, limit } }),
        })
    })
    // By default tall enough that the list draws every row of both teams at once, so one snapshot holds the whole list
    await page.setViewportSize({ width: 1280, height })
    await openTeamBalance(page)
    const yearRun = page.waitForResponse(
        response =>
            response.url().includes('/api/salesstub/reports/run') &&
            isYearRun(response.request().postDataJSON())
    )
    await setPeriod(page, `${year}-01-01`, `${year}-12-31`)
    await yearRun
    await expect(page.getByTestId('report-updating')).toHaveCount(0)
    const firstSale = rowOf(page, `${stem}A 00`)
    await expect(firstSale).toBeVisible()
    return { stem, teams, cursors, sent, firstSale }
}

export async function chooseOption(page: Page, selectTestId: string, value: string) {
    await page.getByTestId(selectTestId).click()
    await page.getByTestId(`${selectTestId}-${value}`).click()
}

/**
 * A new report over sales with the columns customer (0, which names an opened row), the record of the team (1, id `team`)
 * and the sum of the amount (2). The builder stays open.
 */
export async function startTeamSales(page: Page) {
    await startReport(page, SALES_SOURCE)
    await page.getByTestId('report-builder-add-column').click()
    await page
        .getByTestId('report-builder-picker')
        .getByTestId('report-builder-pick-record-team')
        .click()
    await addColumn(page, ['amount'])
    await chooseOption(page, 'report-builder-column-2-aggregate', 'sum')
}

/**
 * Puts the draft of `startTeamSales` in groups by team, and adds the region of the team from the record of the group
 * (column 3, id `formula`). The group has no subtotals.
 */
export async function groupWithTeamRegion(page: Page) {
    await page.getByTestId('report-builder-section-group').click()
    await page.getByTestId('report-builder-group-add').click()
    await chooseOption(page, 'report-builder-group-0-col', 'team')
    // Subtotals start on. Without them, the row of an open group keeps its figures
    await page.getByTestId('report-builder-group-0-subtotals').click()
    await page.getByTestId('report-builder-add-formula').click()
    const f = 'report-builder-column-3-formula'
    await chooseOption(page, `${f}-root-part`, 'record')
    await expect(page.getByTestId(`${f}-root-record-group`)).toHaveText('Team')
    await page.getByTestId(`${f}-root-record-field`).click()
    await page
        .getByTestId('report-builder-picker')
        .getByTestId('report-builder-pick-field-region')
        .click()
}

/** Saves a new report, and waits for its own view. */
export async function saveNewReport(page: Page, title: string) {
    await page.getByTestId('report-builder-title').fill(title)
    await page.getByTestId('report-builder-save').click()
    await expect(page.getByTestId('report-builder')).toBeHidden()
    // the address is the subject: the saved report has an address of its own, which a reload and a copied link open
    await expect(page).toHaveURL(/\/a\/reports\/[0-9A-HJKMNP-TV-Z]{26}(\?|$)/)
    await expect(page.getByTestId('report-title')).toHaveText(title)
}

const XML_ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
}

function xmlText(xml: string): string {
    const texts = [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(m => m[1])
    return texts
        .join('')
        .replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => XML_ENTITIES[name] ?? '')
}

/**
 * The text of each row of the first sheet of an exported Excel file, by the number of the row (from 1): its cells in
 * order, with no blank one. The text of a cell is its shared string, its inline string or its value.
 */
export function xlsxRows(bytes: Uint8Array): Map<number, string[]> {
    const files = unzipSync(bytes)
    const read = (name: string) => {
        const file = files[name]
        return file ? strFromU8(file) : ''
    }
    const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m =>
        xmlText(m[1] ?? '')
    )
    const rows = new Map<number, string[]>()
    for (const row of read('xl/worksheets/sheet1.xml').matchAll(
        /<row\b[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/g
    )) {
        const cells: string[] = []
        for (const cell of (row[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const [, attributes = '', body = ''] = cell
            const value = /<v>([^<]*)<\/v>/.exec(body)?.[1]
            const ownText = /\bt="inlineStr"/.test(attributes) ? xmlText(body) : (value ?? '')
            const text = /\bt="s"/.test(attributes) ? (shared[Number(value)] ?? '') : ownText
            if (text !== '') cells.push(text)
        }
        rows.set(Number(row[1]), cells)
    }
    return rows
}
