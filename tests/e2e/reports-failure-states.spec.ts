import type { Page, Route } from '@playwright/test'
import { expect, test } from './harness/test'
import { loginAs } from './helpers'

import { cellOf, rowOf } from './report-view-helpers'
import {
    DRILLED_TITLE,
    drillPanel,
    hubRow,
    loginAsShippedOwner,
    openDrilled,
    openReportsHub,
    seedStub,
    setPeriod,
    TEAM_TOTALS_TITLE,
    uniqueName,
} from './reports-helpers'

/**
 * The report view's failure states and their Retry, on the stub's "Stub team
 * totals" (owned by the shipped reports' owner) over a team and a sale this test
 * adds through the stub's screen. The failures are made by answering the report's
 * own requests in the browser (page.route); nothing is written outside the UI. Only
 * the run that needs too much memory gets its answer from the server: the browser
 * sends a larger report in its place.
 *
 * A failed request is answered with a 404: a status the run does not retry
 * (useReportRun retries only a 5xx or a lost connection, twice, before it shows the
 * error) and that is not one of the run's refusals (run-client.ts refusalOf), so
 * one failed request shows the error state. Every request fails until the test
 * lifts the failure just before it presses Retry, so a second request the screen
 * might send cannot clear the state before it is read.
 */

const NOT_FOUND = {
    status: 404,
    json: { error: { code: 'not_found', message: 'Not found.' } },
}

/** Answers every request to `url` with `answer` until the returned lift is called. */
async function failUntilLifted(
    page: Page,
    url: string,
    answer: Parameters<Route['fulfill']>[0]
): Promise<() => void> {
    const failure = { isOn: true }
    await page.route(url, route => (failure.isOn ? route.fulfill(answer) : route.continue()))
    return () => {
        failure.isOn = false
    }
}

async function seedTeam(page: Page): Promise<string> {
    await loginAsShippedOwner(page)
    const team = uniqueName('Failing team')
    await seedStub(page, {
        teams: [{ name: team }],
        sales: [{ team, customer: 'Fay', amount: 100, cost: 0, day: '2026-01-05' }],
    })
    return team
}

async function openTeamTotals(page: Page) {
    await openReportsHub(page)
    await page.getByTestId('reports-hub-tab-mine').click()
    await hubRow(page, TEAM_TOTALS_TITLE).click()
    await expect(page.getByTestId('report-title')).toHaveText(TEAM_TOTALS_TITLE)
}

test.describe('report failure states', () => {
    test('a run that fails shows the error, and Retry runs it again', async ({ page }) => {
        const team = await seedTeam(page)
        const lift = await failUntilLifted(page, '**/api/salesstub/reports/run', NOT_FOUND)
        await openTeamTotals(page)
        await expect(page.getByTestId('report-error-message')).toHaveText(
            'Could not load this report'
        )
        lift()
        await page.getByTestId('report-retry').click()
        await expect(rowOf(page, team)).toBeVisible()
        await expect(page.getByTestId('report-error')).toHaveCount(0)
    })

    test('a run that takes too long says so, and Retry runs it again', async ({ page }) => {
        const team = await seedTeam(page)
        const lift = await failUntilLifted(page, '**/api/salesstub/reports/run', {
            status: 408,
            json: { error: { code: 'timeout', message: 'The report took too long.' } },
        })
        await openTeamTotals(page)
        await expect(page.getByTestId('report-timeout-message')).toHaveText(
            'This report took too long to run'
        )
        lift()
        await page.getByTestId('report-retry').click()
        await expect(rowOf(page, team)).toBeVisible()
        await expect(page.getByTestId('report-timeout')).toHaveCount(0)
    })

    // The browser sends a larger report in the place of the saved one, and the server answers. It takes hours to build one of
    // 3,250 parts on the screen
    test('a run that needs too much memory says that the report is too large', async ({ page }) => {
        await seedTeam(page)
        const terms = Array.from({ length: 249 }, (_, value) => ({ value }))
        const formula = { op: 'add', args: [{ path: [{ field: 'amount' }] }, ...terms] }
        const columns = Array.from({ length: 13 }, (_, i) => ({ id: `c${i}`, formula }))
        const spec = { version: 4, source: 'salesstub.sales', columns }
        await page.route('**/api/salesstub/reports/run', route => {
            const { options } = route.request().postDataJSON() as { options: object }
            return route.continue({ postData: { spec, params: {}, options } })
        })
        const answer = page.waitForResponse('**/api/salesstub/reports/run')
        await openTeamTotals(page)
        expect((await answer).status()).toBe(500)
        await expect(page.getByTestId('report-too-large-message')).toHaveText(
            'This report is too large to run. Choose a shorter period, or use fewer rows, columns or formulas.'
        )
        await expect(page.getByTestId('report-retry')).toHaveCount(0)
    })

    test('options that fail to load say so in the picker, and its Retry loads them', async ({
        page,
    }) => {
        const team = await seedTeam(page)
        await openTeamTotals(page)
        await expect(rowOf(page, team)).toBeVisible()
        const lift = await failUntilLifted(
            page,
            '**/api/salesstub/reports/param-options',
            NOT_FOUND
        )
        await page.getByTestId('report-add-filter').click()
        await page.getByTestId('report-add-filter-teams').click()
        const picker = page.getByTestId('report-filter-picker')
        await expect(picker.getByTestId('report-filter-load-error')).toHaveText(
            'The options could not be loaded.'
        )
        lift()
        await picker.getByTestId('report-filter-retry').click()
        await expect(picker.getByTestId('report-filter-load-error')).toHaveCount(0)
        await picker.getByTestId('report-filter-search').fill(team)
        await expect(picker.getByRole('checkbox', { name: team, exact: true })).toBeVisible()
    })

    test('the drill panel shows its own loading, its error with Retry, and no access', async ({
        page,
        browser,
        newMember,
    }) => {
        await loginAsShippedOwner(page)
        const team = uniqueName('Panel states')
        await seedStub(page, {
            teams: [{ name: team, region: 'east' }],
            sales: [{ team, customer: 'Pia', amount: 100, cost: 0, day: '2038-01-05' }],
        })
        await page.setViewportSize({ width: 1440, height: 900 })
        await openDrilled(page, DRILLED_TITLE)
        await setPeriod(page, '2038-01-01', '2038-12-31')
        const sourcePath = new URL(page.url()).pathname
        const sourceId = sourcePath.split('/').pop() ?? ''
        const figure = await cellOf(page, 'amount', team)

        // The panel's runs (any report but the source) are held, then failed, until lifted.
        const panelRuns = { mode: 'hold' as 'hold' | 'fail' | 'pass' }
        let release = () => {}
        const held = new Promise<void>(resolve => {
            release = resolve
        })
        await page.route('**/api/salesstub/reports/run', async route => {
            const body = route.request().postDataJSON() as { reportId?: string } | null
            if (body?.reportId === sourceId || panelRuns.mode === 'pass') return route.continue()
            if (panelRuns.mode === 'hold') await held
            return route.fulfill(NOT_FOUND)
        })
        await figure.click()
        const panel = drillPanel(page)
        await expect(panel.getByTestId('report-loading')).toBeVisible()
        await expect(rowOf(page, team)).toBeVisible()
        panelRuns.mode = 'fail'
        release()
        await expect(panel.getByTestId('report-error-message')).toHaveText(
            'Could not load this report'
        )
        panelRuns.mode = 'pass'
        await panel.getByTestId('report-retry').click()
        await expect(rowOf(page, 'Pia', panel)).toBeVisible()
        await expect(panel.getByTestId('report-error')).toHaveCount(0)
        const targetId = new URL(page.url()).searchParams.get('d') ?? ''

        // A member may read the source (published) but not its target (unpublished).
        const member = await newMember()
        const context = await browser.newContext()
        const p = await context.newPage()
        await loginAs(p, member.email, member.password)
        await p.setViewportSize({ width: 1440, height: 900 })
        // Opening a pasted link is a full load by nature.
        await p.goto(`${sourcePath}?d=${targetId}`)
        await expect(drillPanel(p).getByTestId('report-drill-no-access')).toBeVisible()
        await expect(p.getByTestId('report-title')).toHaveText(DRILLED_TITLE)
        await context.close()
    })
})
