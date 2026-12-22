import { type ElementHandle, expect, type Locator, type Page } from '@playwright/test'
import { deriveUsername } from '@tinycld/core/lib/derive-username'
import { strFromU8, unzipSync } from 'fflate'
import PocketBase from 'pocketbase'
import { inStatement, loginAs, navigateToPackage } from './helpers'
import { chooseParamOption, hubRow, rowOf } from './report-view-helpers'

export {
    cellOf,
    chooseParamOption,
    hubRow,
    pressToolbar,
    rowOf,
} from './report-view-helpers'

// Helpers for the reports specs. Fixture names come from the salesstub package
// (tests/scripts/scaffold-reports-stub.ts): sources salesstub.sales ("Stub sales":
// customer, amount, cost, quantity, currency, day, booked (a day kept as text), created (a date-time),
// status; link team), salesstub.teams ("Stub teams": name, region; to-many link
// sales) and salesstub.activity ("Stub activity": the union of sales and returns,
// with kind), all headed "Stub Sales Co", and the shipped reports over sales
// (reports-stub/server/register.go.txt): published "Stub larger side", "Stub
// statement", "Stub period statement" and "Stub period pivot"; unpublished "Stub
// team totals" and "Stub team balance", and the drill reports: published "Stub
// drilled sales" and "Stub drilled by month", whose Amount opens the unpublished
// "Stub sales by team" (only the shipped owner may open it). The published "Stub
// sales by time" shows `created` and opens each row in the stub's record panel (path `panel`).
// The published "Stub stock count" has a cell tone, a view param that leaves columns
// out (showWhen), a write-in column and a natural order key.
// salesstub.floors ("Stub floors") holds one row that every signed-in user reads,
// and the published "Stub calendar year" opens on This calendar year and prints
// that row's floor in its spec header line.
export const SALES_SOURCE = 'salesstub.sales'
export const TEAMS_SOURCE = 'salesstub.teams'
export const ACTIVITY_SOURCE = 'salesstub.activity'
export const FLOORS_SOURCE = 'salesstub.floors'
/** The calendar-year report (register.go.txt `salesstub.calendar_year`). */
export const CALENDAR_YEAR_TITLE = 'Stub calendar year'
/** Its spec header line: the one floor row, 1,234.56 USD (2090000300_salesstub.js.txt). */
export const STUB_FLOOR_LINE = 'Stub floor: $1,234.56'
/** The report with its own empty text (register.go.txt `salesstub.empty_text`); no sale matches it. */
export const EMPTY_TEXT_TITLE = 'Stub empty text'
export const STUB_EMPTY_TEXT = 'No stub sales to show'
export const SHIPPED_TITLE = 'Stub larger side'
export const TEAM_TOTALS_TITLE = 'Stub team totals'
/** The heading the stub's sources print above a report's title. */
export const STUB_HEADING = 'Stub Sales Co'
/** The shipped report's formula column (index 3, id `larger`), as register.go.txt has it. */
export const SHIPPED_FORMULA = {
    op: 'if',
    args: [
        { op: 'gt', args: [{ col: 'amount' }, { col: 'cost' }] },
        { col: 'amount' },
        { col: 'cost' },
    ],
}

/** The drill reports (register.go.txt): two drilled reports and the target they open. */
export const DRILLED_TITLE = 'Stub drilled sales'
export const DRILLED_PIVOT_TITLE = 'Stub drilled by month'
export const DRILL_TARGET_TITLE = 'Stub sales by team'

/** The zone report (register.go.txt `salesstub.by_time`): a date-time column; its rows open the stub's record panel. */
export const ZONE_TITLE = 'Stub sales by time'

/** Opens a published report from the hub. */
export async function openDrilled(page: Page, title: string) {
    await openReportsHub(page)
    await page.getByTestId('reports-hub-tab-published').click()
    await hubRow(page, title).click()
    await expect(inStatement(page, 'report-title')).toHaveText(title)
}

/**
 * Sets a Custom period on the period chip of the report, or of `scope` (the drill
 * panel, whose keys carry the `d.` prefix), and closes its popover.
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

/** The drill panel (D4); its own helpers' scope. */
export function drillPanel(page: Page): Locator {
    return page.getByTestId('report-drill-panel')
}

/** The record panel (D5) a detail row opens beside the report. */
export function recordPanel(page: Page): Locator {
    return page.getByTestId('report-record-panel')
}

let counter = 0

/** A name no other spec, worker or run uses. */
export function uniqueName(prefix: string): string {
    counter += 1
    return `${prefix} ${process.env.TEST_WORKER_INDEX ?? '0'}${Date.now().toString(36)}${counter}`
}

export async function openReportStub(page: Page) {
    await navigateToPackage(page, 'salesstub', { waitFor: page.getByTestId('salesstub-landing') })
}

/**
 * Opens the Reports hub with all its tabs. Core's navigation has no entry for the
 * hub: a package links to it, and the stub's landing screen holds that link. Call it
 * at the default viewport (openReportStub presses a rail link), then set a phone size.
 */
export async function openReportsHub(page: Page) {
    const hub = page.getByTestId('reports-hub-heading')
    await openReportStub(page)
    await page.getByTestId('salesstub-open-reports').click()
    await expect(hub).toBeVisible()
    await expect(page.getByTestId('reports-hub')).toBeVisible()
}

const REGION_LABELS = { north: 'North', south: 'South', east: 'East', none: 'No region' } as const

export async function addTeam(
    page: Page,
    name: string,
    region: keyof typeof REGION_LABELS = 'north'
) {
    await page.getByTestId('salesstub-team-name').fill(name)
    // The team form's radios come first on the screen, so the first match is its own.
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
 * Answers the page's realtime subscriptions here, so none reaches the server. A
 * report on screen runs again after each write to a collection it read (its
 * `collection/<name>` topics), and the other worker writes stub sales and teams at
 * any time. Call it before login when a test counts a report's runs: then no
 * subscription made before the route reaches the server.
 */
export async function cutRealtimeSubscriptions(page: Page) {
    await page.route('**/api/realtime', route =>
        route.request().method() === 'POST' ? route.fulfill({ status: 204 }) : route.fallback()
    )
}

/**
 * Saves teams, sales and returns in one save through the stub's "Data set" form,
 * in the order given (teams, then sales, then returns). Use it for a spec's seed:
 * a round of the single forms for each row was most of the time of many specs. A
 * sale or a return can name a team of the set or one saved before. Opens the stub
 * screen first when the page is not on it.
 */
export async function seedStub(page: Page, data: StubData) {
    if ((await page.getByTestId('salesstub-landing').count()) === 0) await openReportStub(page)
    const label = uniqueName('set')
    const json = JSON.stringify({
        label,
        // The stub stores "No region" as a blank region (screens/index.tsx teamSchema).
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
    /** Customers are named `${customerPrefix} 00`, `${customerPrefix} 01`, … */
    customerPrefix: string
    count: number
    /** The first sale's day; each next sale is one day later. */
    firstDay: string
    /** The first sale's amount; each next sale's is one more. */
    firstAmount: number
    cost: number
    quantity: number
}

/**
 * Adds `count` open sales in one save through the stub's "Many sales" form: one
 * form, not `count` rounds of the single-sale form, which took most of a spec's
 * time budget.
 */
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

/** New report → pick a source → the builder opens on a draft. */
export async function startReport(page: Page, sourceKey: string) {
    await page.getByTestId('reports-hub-new').click()
    await page.getByTestId(`reports-new-source-${sourceKey}`).click()
    await expect(page.getByTestId('report-builder')).toBeVisible()
}

/**
 * Adds a column through the picker: link keys, then a field key. `mode` answers the
 * to-many choice of the last link; the links before it must be to-one.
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
    await picker.getByTestId(`report-builder-pick-field-${keys[keys.length - 1]}`).click()
    await expect(picker).toBeHidden()
}

/** Holds every report run until the returned release is called. */
export async function holdRuns(page: Page): Promise<() => void> {
    let release = () => {}
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    await page.route('**/api/reports/run', async route => {
        await held
        await route.continue()
    })
    return release
}

/** The report list's own scroller: the row's nearest vertical (overflow-y: auto) ancestor. */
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

/** Scrolls the report list so the row's top edge lands `below` px under the list's top edge. */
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

// The stub's shipped "Stub team balance" (salesstub.team_balance): sales grouped by
// team, each team open by default, with an opening row ("Before the period"), a
// running balance and a subtotal row ("Total <team>"). Shipped reports belong to
// the seed's admin, so these helpers run after loginAsShippedOwner.
export const TEAM_BALANCE_TITLE = 'Stub team balance'
const YEAR = new Date().getFullYear()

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
 * The rows' ids in screen order, read in one snapshot. A row drawn twice is listed
 * twice, so a repeat can be counted (a sticky copy has its own test id and is not
 * listed).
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

/**
 * A run request as the client sent it, before openPagedTeams' route shrinks its page.
 * `expandAll` is the fold the request asked for, so a test can tell an Expand all
 * run from a live rerun of the earlier, collapsed state.
 */
export type SentRun = { cursor?: string; limit?: number; expandAll: boolean }

// The client's page sizes: its usual page (RUN_PAGE_SIZE) and the server's most
// (RUN_MAX_PAGE), which a fold run asks for while it looks for the group in view.
export const USUAL_PAGE = 200
export const MAX_PAGE = 1000

export interface PagedTeamsOptions {
    /** Teams of one sale each, after the two teams of six. */
    smallTeams?: number
    /** A next page (a request with a cursor) waits for it. */
    nextPages?: Promise<void>
    /** Team n's sales start at baseAmount × n cents and go up a cent each. */
    baseAmount?: number
    /** The rows a page holds once the route shrinks the client's sizes (default 5). */
    pageRows?: number
    /**
     * Refuses (400) the first next page of the run filtered to the teams, once. After
     * it, a rerun of that run waits until the test calls the returned `releaseReruns`
     * (call it after the Retry press).
     */
    refuseFirstNextPage?: boolean
    /**
     * The window height the report opens at (default 1600, which draws every row of
     * two teams). A short window loads no next page until the reader scrolls.
     */
    height?: number
}

// What the server answers for a cursor it cannot read (run.go `invalid`).
const CURSOR_REFUSAL = { status: 400, message: 'The page cursor is not valid.', data: {} }

/**
 * Signs in, seeds two teams of six sales each (team A first), and `smallTeams` more
 * teams of one sale each after them, and opens the report on them alone, in pages
 * of `pageRows` rows. A page counts group, opening, detail and subtotal rows (J1a),
 * so team A alone is 9 rows (group, opening, six sales, subtotal) and a small team 4.
 */
export async function openPagedTeams(page: Page, prefix: string, opts: PagedTeamsOptions = {}) {
    const { smallTeams = 0, nextPages, baseAmount = 100, pageRows = 5, height = 1600 } = opts
    let isRefusing = opts.refuseFirstNextPage === true
    await loginAsShippedOwner(page)
    const stem = uniqueName(prefix)
    const letters = 'ABCDEFGH'.slice(0, 2 + smallTeams)
    const teams = [...letters].map(letter => `${stem} ${letter}`)
    // The first two teams have six sales, from 1 February, a day apart and a cent
    // up each; the rest have one.
    const sales = teams.flatMap((team, i) =>
        Array.from({ length: i < 2 ? 6 : 1 }, (_, n) => ({
            team,
            customer: `${stem}${letters[i]} ${String(n).padStart(2, '0')}`,
            amount: baseAmount * (i + 1) + n,
            cost: 0,
            quantity: 1,
            day: `${YEAR}-02-${String(n + 1).padStart(2, '0')}`,
        }))
    )
    await seedStub(page, { teams: teams.map(name => ({ name })), sales })
    const cursors: string[] = []
    const sent: SentRun[] = []
    // From the refused next page until the test calls releaseReruns, a rerun of the
    // teams run waits. A report on screen runs again after each change to the rows it
    // read, and another worker adds sales to the same collection. A rerun that lands
    // clears the failed-page row and lets the list load the next page itself, so the
    // Retry the test is about to press would be gone. While a rerun is in flight the
    // row stays, and Retry waits for the rerun before it loads the page.
    let heldReruns: Promise<void> | undefined
    let releaseReruns = () => {}
    await page.route('**/api/reports/run', async route => {
        const body = route.request().postDataJSON()
        const cursor: string | undefined = body.options?.cursor
        // Only the run filtered to these teams: the first, unfiltered run pages too.
        const isTeamsRun = body.params?.teams !== undefined
        if (!cursor && isTeamsRun && heldReruns) await heldReruns
        if (cursor && isRefusing && isTeamsRun) {
            isRefusing = false
            heldReruns = new Promise<void>(resolve => {
                releaseReruns = resolve
            })
            await route.fulfill({
                status: 400,
                contentType: 'application/json',
                body: JSON.stringify(CURSOR_REFUSAL),
            })
            return
        }
        if (cursor && nextPages) await nextPages
        if (cursor && isTeamsRun) cursors.push(cursor)
        sent.push({
            cursor,
            limit: body.options?.limit,
            expandAll: body.options?.expandAll === true,
        })
        // The client's page sizes become pageRows. A fold run asks for max(200, the
        // rows in view), which is 200 here, and then the server's most while it looks
        // for the group in view, so it also gets pages of pageRows and joins them
        // until it holds the rows that were in view.
        const asked = body.options?.limit
        const limit = asked === USUAL_PAGE || asked === MAX_PAGE ? pageRows : asked
        await route.continue({
            postData: JSON.stringify({ ...body, options: { ...body.options, limit } }),
        })
    })
    // By default tall enough that the list draws every row of both teams at once, so
    // one snapshot holds the whole merged list (the list draws only rows near the view).
    await page.setViewportSize({ width: 1280, height })
    await openTeamBalance(page)
    // The first run has no Teams filter, so it shows these sales too: no row
    // tells the two runs apart. Once the run with the Teams filter has answered
    // and the view no longer says "Updating…", every row is the new run's.
    await expect(detailLabels(page).first()).toBeVisible()
    const teamsRun = page.waitForResponse(
        response =>
            response.url().includes('/api/reports/run') &&
            response.request().postDataJSON()?.params?.teams !== undefined
    )
    await showTeams(page, stem, teams)
    await teamsRun
    await expect(page.getByTestId('report-updating')).toHaveCount(0)
    const firstSale = rowOf(page, `${stem}A 00`)
    await expect(firstSale).toBeVisible()
    return {
        stem,
        teams,
        cursors,
        sent,
        firstSale,
        // With refuseFirstNextPage: lets the reruns that waited since the refusal go on.
        releaseReruns: () => releaseReruns(),
    }
}

export async function chooseOption(page: Page, selectTestId: string, value: string) {
    await page.getByTestId(selectTestId).click()
    await page.getByTestId(`${selectTestId}-${value}`).click()
}

/**
 * A new report over sales with columns customer (0, which names opened rows), the
 * team record (1, id `team`) and the amount summed (2). The builder stays open.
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
 * Groups startTeamSales's draft by team and adds the team's region, read from the
 * group's record (formula column 3, id `formula`): the group row and every opened
 * row of the team show it. The group has no subtotals.
 */
export async function groupWithTeamRegion(page: Page) {
    await page.getByTestId('report-builder-section-group').click()
    await page.getByTestId('report-builder-group-add').click()
    await chooseOption(page, 'report-builder-group-0-col', 'team')
    // No subtotal rows (they start on), so an open group's row keeps its figures.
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

/** Saves a new report and waits for its own view (the builder closes, the URL changes). */
export async function saveNewReport(page: Page, title: string) {
    await page.getByTestId('report-builder-title').fill(title)
    await page.getByTestId('report-builder-save').click()
    await expect(page.getByTestId('report-builder')).toBeHidden()
    await expect(page).toHaveURL(/\/a\/reports\/[a-z0-9]{15}(\?|$)/)
    await expect(page.getByTestId('report-title')).toHaveText(title)
}

const ADMIN_LOGIN = process.env.ADMIN_USER_LOGIN || 'admin@tinycld.org'
const ADMIN_PASSWORD = process.env.ADMIN_USER_PW || 'AdminPass1234!'

// A PocketBase client signed in as the e2e server's superuser, for the one fixture
// reports-share.spec.ts seeds (its header says why). scripts/e2e-serve.ts creates
// this superuser from the same variables and defaults.
export async function superuserClient(): Promise<PocketBase> {
    const pb = new PocketBase(`http://127.0.0.1:${process.env.E2E_PORT ?? 7200}`)
    pb.autoCancellation(false)
    await pb.collection('_superusers').authWithPassword(ADMIN_LOGIN, ADMIN_PASSWORD)
    return pb
}

/**
 * Signs in as the owner of the shipped reports: the oldest active owner
 * (shipped.go firstAdmin), which is the seed's admin app user (scripts/seed-db.ts
 * ensureAdminAppUser), created before the shared test user. It signs in by its
 * username, which the seed derives from the email: the e2e server's users sign in
 * by username.
 */
export async function loginAsShippedOwner(page: Page) {
    await loginAs(page, deriveUsername(ADMIN_LOGIN), ADMIN_PASSWORD)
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
        .replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => XML_ENTITIES[name])
}

/**
 * The text of each row of an exported Excel file's first sheet, by row number
 * (1-based): its cells in order, the blank ones left out. A cell's text is its
 * shared string, its inline string or its value.
 */
export function xlsxRows(bytes: Uint8Array): Map<number, string[]> {
    const files = unzipSync(bytes)
    const read = (name: string) => (files[name] ? strFromU8(files[name]) : '')
    const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m =>
        xmlText(m[1])
    )
    const rows = new Map<number, string[]>()
    for (const row of read('xl/worksheets/sheet1.xml').matchAll(
        /<row\b[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/g
    )) {
        const cells: string[] = []
        for (const cell of row[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const body = cell[2] ?? ''
            const value = /<v>([^<]*)<\/v>/.exec(body)?.[1]
            const text = /\bt="s"/.test(cell[1])
                ? (shared[Number(value)] ?? '')
                : /\bt="inlineStr"/.test(cell[1])
                  ? xmlText(body)
                  : (value ?? '')
            if (text !== '') cells.push(text)
        }
        rows.set(Number(row[1]), cells)
    }
    return rows
}
