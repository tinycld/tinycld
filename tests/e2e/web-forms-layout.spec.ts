/**
 * The layout of the public page: a select is a menu, a field width of "Fit" and of "On narrow screens" hold at each
 * width, and on a phone no field runs past its cell or the screen.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { PHONE } from './helpers'
import {
    buildAndPublish,
    fillAndSend,
    ROLE,
    submissionsNamed,
    visitAnonymously,
} from './public-form-helpers'

/** The width below which the form is narrow. */
const NARROW_BELOW = 640
/** Sub-pixel rounding of the layout. */
const EPSILON = 0.5
const TOLERANCE = 1

const VIEWPORTS = [
    { width: 1280, height: 720, side: 'wide' },
    { width: 911, height: 720, side: 'wide' },
    { width: 640, height: 720, side: 'narrow' },
    { width: 390, height: 844, side: 'narrow' },
] as const

const QUARTER_KEYS = ['start_date', 'end_date', 'team']
const FIT_KEY = 'level'
const NARROW_KEY = 'team'
const DATE_KEYS = ['start_date', 'end_date']

/** A select with no display, the default of the builder, is a menu: its options stay hidden until the visitor opens it. */
test('a select field is a dropdown on the public page', async ({ page, browser, server }) => {
    const url = await buildAndPublish(page, 'Select', { fields: [ROLE] })
    const visitor = await visitAnonymously(browser, url)
    const role = visitor.getByLabel('Role: Choose…', { exact: true })
    await expect(role).toBeVisible()
    await expect(visitor.getByText('Designer', { exact: true })).toBeHidden()

    await role.click()
    await visitor.getByRole('menuitem', { name: 'Designer' }).click()
    await expect(visitor.getByLabel('Role: Designer', { exact: true })).toBeVisible()

    const name = `Select visitor ${Date.now()}`
    await fillAndSend(visitor, name)
    await expect(visitor.getByTestId('web-form-confirmation')).toBeVisible()
    const [row] = await submissionsNamed(server, name)
    expect(row?.answers.role).toBe('design')
})

/**
 * One snapshot of the form: the container, every cell and its bordered box, and the max-content width of the fit cell
 * (its style set to max-content for one synchronous read, then restored, so nothing paints in between).
 */
async function snapshot(visitor: Page) {
    return visitor.evaluate(
        ({ keys, fitKey }) => {
            const byId = (id: string) => {
                const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
                if (!el) throw new Error(`no ${id}`)
                return el
            }
            const box = (el: Element) => {
                const r = el.getBoundingClientRect()
                return { left: r.left, right: r.right, top: r.top, width: r.width }
            }
            const container = box(byId('web-form'))
            const cells = Object.fromEntries(
                keys.map(key => [
                    key,
                    {
                        cell: box(byId(`form-field-${key}`)),
                        box: box(byId(`form-field-${key}-box`)),
                    },
                ])
            )
            const fit = byId(`form-field-${fitKey}`)
            const saved = fit.style.cssText
            fit.style.flex = '0 0 auto'
            fit.style.width = 'max-content'
            fit.style.maxWidth = 'none'
            fit.style.minWidth = '0'
            const contentWidth = fit.getBoundingClientRect().width
            fit.style.cssText = saved
            const boxes = [...document.querySelectorAll('[data-testid$="-box"]')]
                .filter(el => el.getAttribute('data-testid')?.startsWith('form-field-'))
                .map(el => el.getBoundingClientRect().right)
            return { container, cells, contentWidth, widestBoxRight: Math.max(...boxes) }
        },
        { keys: [...QUARTER_KEYS, FIT_KEY], fitKey: FIT_KEY }
    )
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>

const near = (a: number, b: number, tolerance = TOLERANCE) => Math.abs(a - b) <= tolerance

/** What must hold at this width, as booleans, so one poll reports every miss. */
function verdict(s: Snapshot) {
    const fit = s.cells[FIT_KEY].cell
    const start = s.cells.start_date.cell
    const narrow = s.cells[NARROW_KEY]
    const isWide = s.container.width >= NARROW_BELOW
    const common = {
        side: isWide ? 'wide' : 'narrow',
        fitIsItsContentWidth: near(fit.width, s.contentWidth),
        nothingPastTheRightEdge: s.widestBoxRight <= s.container.right + EPSILON,
    }
    if (isWide) {
        return {
            ...common,
            fitSharesTheQuartersRow: QUARTER_KEYS.every(k =>
                near(s.cells[k].cell.top, fit.top, EPSILON)
            ),
            narrowFieldIsAQuarter: near(narrow.cell.width, start.width),
            fitIsNotStretched: fit.width < s.container.width / 2,
        }
    }
    return {
        ...common,
        narrowFieldSpansTheForm: near(narrow.box.width, s.container.width),
        datesAreHalf: near(start.width, narrow.cell.width / 2),
        fitIsNotFull: fit.width < s.container.width - TOLERANCE,
    }
}

test('a fit field keeps its content width and a narrow width applies below 640 px', async ({
    page,
    browser,
}) => {
    const url = await buildAndPublish(page, 'Widths', {
        fields: [
            { kind: 'date', label: 'Start date', width: 'quarter' },
            { kind: 'date', label: 'End date', width: 'quarter' },
            { ...ROLE, label: 'Team', width: 'quarter', narrowWidth: 'full' },
            { ...ROLE, label: 'Level', width: 'auto' },
        ],
    })
    const [first] = VIEWPORTS
    const visitor = await visitAnonymously(browser, url, first)
    await expect(visitor.getByTestId(`form-field-${FIT_KEY}`)).toBeVisible()
    const fitWidths: number[] = []
    for (const viewport of VIEWPORTS) {
        await visitor.setViewportSize(viewport)
        const expected =
            viewport.side === 'wide'
                ? {
                      fitSharesTheQuartersRow: true,
                      narrowFieldIsAQuarter: true,
                      fitIsNotStretched: true,
                  }
                : { narrowFieldSpansTheForm: true, datesAreHalf: true, fitIsNotFull: true }
        await expect
            .poll(async () => verdict(await snapshot(visitor)), {
                message: `viewport ${viewport.width}`,
            })
            .toEqual({
                side: viewport.side,
                fitIsItsContentWidth: true,
                nothingPastTheRightEdge: true,
                ...expected,
            })
        fitWidths.push((await snapshot(visitor)).cells[FIT_KEY].cell.width)
    }
    const [fitAt1280] = fitWidths
    expect(fitWidths.every(w => near(w, fitAt1280))).toBe(true)
})

type Box = { x: number; y: number; width: number; height: number }

async function boxOf(locator: Locator): Promise<Box> {
    const box = await locator.boundingBox()
    if (!box) throw new Error('element has no box')
    return box
}

const right = (b: Box) => b.x + b.width

/** One snapshot of a date field: its input, its bordered frame and its calendar button. */
async function dateFieldLayout(visitor: Page, key: string) {
    const input = visitor.getByTestId(`form-input-${key}`)
    const [inputBox, frameBox, buttonBox] = await Promise.all([
        boxOf(input),
        boxOf(input.locator('xpath=..')),
        boxOf(visitor.getByTestId(`form-input-${key}-open`)),
    ])
    return {
        buttonInsideFrame:
            buttonBox.x >= frameBox.x - EPSILON && right(buttonBox) <= right(frameBox) + EPSILON,
        buttonInsideViewport: right(buttonBox) <= PHONE.width + EPSILON,
        frameInsideViewport: right(frameBox) <= PHONE.width + EPSILON,
        // Beside its input: no overlap, at most 8 px apart.
        buttonBesideInput:
            buttonBox.x >= right(inputBox) - EPSILON &&
            buttonBox.x - right(inputBox) <= 8 + EPSILON,
    }
}

/** How far the widest part of a field (input, stepper, button) runs past the right edge of its own cell. */
async function overflowOfCell(visitor: Page, key: string) {
    return visitor.getByTestId(`form-field-${key}`).evaluate(cell => {
        const edge = cell.getBoundingClientRect().right
        const parts = [...cell.querySelectorAll('*')].map(el => el.getBoundingClientRect().right)
        return Math.round(Math.max(edge, ...parts) - edge)
    })
}

/** The widest right edge of any field control on the page. */
async function widestRightEdge(visitor: Page) {
    return visitor
        .locator('[data-testid^="form-input-"]')
        .evaluateAll(els => Math.max(...els.map(el => el.getBoundingClientRect().right)))
}

/**
 * On a phone a quarter field is half width, so the input and the calendar button of a date share a slot of about
 * 150 px. The button stays inside the border of the field, and no field runs past the right edge of the screen.
 */
test('date, number and select fields stay inside a phone screen', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Phone layout', {
        fields: [
            { kind: 'date', label: 'Start date', width: 'quarter' },
            { kind: 'date', label: 'End date', width: 'quarter' },
            { kind: 'number', label: 'Seats', width: 'quarter' },
            { ...ROLE, label: 'Team', width: 'quarter' },
        ],
    })
    const visitor = await visitAnonymously(browser, url, PHONE)
    await expect(visitor.getByTestId('form-input-start_date')).toBeVisible()

    for (const key of DATE_KEYS) {
        await expect
            .poll(() => dateFieldLayout(visitor, key), { message: key })
            .toEqual({
                buttonInsideFrame: true,
                buttonInsideViewport: true,
                frameInsideViewport: true,
                buttonBesideInput: true,
            })
    }

    await expect(visitor.getByTestId('form-input-seats')).toBeVisible()
    await expect(visitor.getByTestId('form-input-team')).toBeVisible()
    await expect.poll(() => widestRightEdge(visitor)).toBeLessThanOrEqual(PHONE.width + EPSILON)
    // The stepper or the calendar button of a half-width cell must not run into its neighbor.
    for (const key of [...DATE_KEYS, 'seats', 'team']) {
        await expect.poll(() => overflowOfCell(visitor, key), { message: key }).toBe(0)
    }
})
