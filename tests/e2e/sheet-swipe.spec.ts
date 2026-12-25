// A swipe on a core Sheet closes it past a threshold, and springs back under it. The cases run on the sheets of a
// report on a phone: the share dialog, the export menu and the builder. The case of an owner that refuses the close needs
// the "Email report" dialog, and waits in `legacy/` for G14.
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { PHONE } from './helpers'
import { openExportMenu, pressToolbar } from './report-view-helpers'
import { loginAsShippedOwner, openTeamBalance } from './reports-helpers'

const DESKTOP = { width: 1600, height: 900 }

test.use({ hasTouch: true })

/** Opens the shipped "Team balance" report, then turns the viewport into a phone. */
async function openPhoneReport(page: Page) {
    await loginAsShippedOwner(page)
    await page.setViewportSize(DESKTOP)
    await openTeamBalance(page)
    await expect(page.getByTestId('report-export-open')).toBeEnabled()
    await page.setViewportSize(PHONE)
    await expect(page.getByTestId('toolbar-more-button')).toBeVisible()
}

/** Opens the report's share sheet on a phone and waits for it at rest. */
async function openShareSheet(page: Page): Promise<Locator> {
    await openPhoneReport(page)
    await pressToolbar(page, 'report-share-open', 'Share')
    const sheet = page.getByTestId('report-share-dialog')
    await expect(sheet.getByTestId('sheet-handle')).toBeVisible()
    await expect.poll(() => sheetState(sheet)).toEqual(AT_REST)
    return sheet
}

const AT_REST = { inViewport: true, atRest: true, backdropShown: true }

/**
 * Where the sheet is drawn, read in one snapshot: inside the viewport, not slid
 * away from its resting edge, and its backdrop at full opacity.
 */
async function sheetState(sheet: Locator) {
    const box = await sheet.boundingBox()
    const viewport = sheet.page().viewportSize()
    const inViewport =
        !!box &&
        !!viewport &&
        box.y >= -1 &&
        box.y + box.height <= viewport.height + 1 &&
        box.height > 0
    const { atRest, backdropOpacity } = await sheet.evaluate(el => {
        // At rest the sheet's slide (its translateY) is 0.
        const transform = getComputedStyle(el).transform
        const slide = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).f
        // A sheet with a close button of its own gives its backdrop no name, so the mark of a backdrop finds it: the
        // nearest one above the sheet.
        let opacity = 0
        for (let node = el.parentElement; node; node = node.parentElement) {
            const backdrop = node.querySelector('[data-overlay-backdrop="true"]')
            if (!backdrop) continue
            opacity = 1
            for (let n: Element | null = backdrop; n; n = n.parentElement) {
                opacity *= Number(getComputedStyle(n).opacity)
            }
            break
        }
        return {
            atRest: Math.abs(slide) <= 1,
            backdropOpacity: opacity,
        }
    })
    return { inViewport, atRest, backdropShown: backdropOpacity > 0.99 }
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * A finger drag down from the sheet's handle, sent as raw touch points (see
 * reports-wrap.spec.ts for why not synthesizeScrollGesture). `slow` paces the
 * moves and holds still before the finger lifts, so the drag ends with no flick.
 */
async function swipeDown(sheet: Locator, distance: number, slow = false) {
    await swipeFrom(sheet.page(), await centerOf(sheet.getByTestId('sheet-handle')), distance, slow)
}

type Point = { x: number; y: number }

async function centerOf(target: Locator): Promise<Point> {
    const box = await target.boundingBox()
    if (!box) throw new Error('the swipe start is not drawn')
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/**
 * The same finger drag, from `start`. A positive `distance` drags down, a
 * negative one up.
 */
async function swipeFrom(page: Page, { x, y }: Point, distance: number, slow = false) {
    const cdp = await page.context().newCDPSession(page)
    const steps = 20
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let i = 1; i <= steps; i++) {
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x, y: y + (distance * i) / steps }],
        })
        if (slow) await pause(30)
    }
    if (slow) {
        for (let i = 0; i < 6; i++) {
            await pause(30)
            await cdp.send('Input.dispatchTouchEvent', {
                type: 'touchMove',
                touchPoints: [{ x, y: y + distance }],
            })
        }
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
}

/**
 * Starts reading the sheet's slide (its translateY) on every frame, until its
 * node leaves the page or 5 s pass. The result is read once the swipe is done.
 */
async function sampleSlideUntilGone(sheet: Locator) {
    const node = await sheet.elementHandle()
    if (!node) throw new Error('the sheet is not drawn')
    return node.evaluate(
        el =>
            new Promise<{ slides: number[]; isGone: boolean }>(resolve => {
                const slides: number[] = []
                const started = performance.now()
                const read = () => {
                    if (!el.isConnected) return resolve({ slides, isGone: true })
                    const transform = getComputedStyle(el).transform
                    slides.push(transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).f)
                    if (performance.now() - started > 5000)
                        return resolve({ slides, isGone: false })
                    requestAnimationFrame(read)
                }
                read()
            })
    )
}

/**
 * The largest step back toward rest in a run of slides, measured away from the
 * sheet's edge (`dir` 1 for a bottom sheet, -1 for a top sheet). A sheet that
 * leaves without a bounce only ever moves away from its edge.
 */
function largestStepBack(slides: number[], dir: 1 | -1) {
    let farthest = 0
    let stepBack = 0
    for (const slide of slides) {
        const away = dir * slide
        farthest = Math.max(farthest, away)
        stepBack = Math.max(stepBack, farthest - away)
    }
    return { farthest, stepBack }
}

/**
 * Swipes past the threshold, away from the sheet's edge, on an owner that
 * closes, and checks the sheet slides on out from where the finger left it and
 * is gone, never sliding back toward rest first.
 */
async function acceptedSwipeLeaves(sheet: Locator, start: Point, dir: 1 | -1) {
    const samples = sampleSlideUntilGone(sheet)
    // 200 px clears the 100 px threshold and keeps a swipe up on the screen.
    await swipeFrom(sheet.page(), start, dir * 200)
    const { slides, isGone } = await samples
    const { farthest, stepBack } = largestStepBack(slides, dir)
    expect(farthest, 'the drag moves the sheet away from its edge').toBeGreaterThan(100)
    expect(stepBack, 'the closed sheet never slides back toward rest').toBeLessThanOrEqual(2)
    expect(isGone, 'the closed sheet leaves the page').toBe(true)
    await expect(sheet).toHaveCount(0)
}

test.describe('sheet: swipe-down to close', () => {
    test('a short swipe snaps the sheet back to rest', async ({ page }) => {
        const sheet = await openShareSheet(page)
        await swipeDown(sheet, 40, true)
        await expect.poll(() => sheetState(sheet)).toEqual(AT_REST)
        await expect(sheet).toHaveCount(1)
    })

    test('a swipe past the threshold closes the sheet', async ({ page }) => {
        const sheet = await openShareSheet(page)
        await swipeDown(sheet, 300)
        await expect(sheet).toHaveCount(0)
    })
})

test.describe('sheet: an accepted swipe close with motion', () => {
    test.use({ reducedMotion: 'no-preference' })

    // A core Menu on a phone is a top sheet when its trigger is near the top, and
    // it stays mounted when it closes, so the sheet's own exit slide runs.
    test('a swipe up on a top sheet slides it out without a bounce back', async ({ page }) => {
        await openPhoneReport(page)
        await openExportMenu(page)
        const csvRow = page.getByTestId('report-export-csv')
        await expect(csvRow).toBeVisible()
        const handle = page.getByTestId('sheet-handle')
        const sheet = handle.locator('xpath=..')
        await expect(sheet.getByTestId('report-export-csv')).toBeVisible()
        // A top sheet draws its handle at its far (bottom) end, under the rows.
        await expect
            .poll(async () => {
                const row = await csvRow.boundingBox()
                const pill = await handle.boundingBox()
                return !!row && !!pill && pill.y > row.y + row.height
            })
            .toBe(true)
        await expect.poll(() => sheetState(sheet)).toEqual(AT_REST)
        await acceptedSwipeLeaves(sheet, await centerOf(handle), -1)
    })

    // An edit closes by a URL param change, which lands in a later commit than
    // the one right after the close request.
    test('a swipe down on the report builder, which closes a commit later, slides it out without a bounce back', async ({
        page,
    }) => {
        await openPhoneReport(page)
        await pressToolbar(page, 'report-edit-open', 'Edit report')
        const sheet = page.getByTestId('report-builder')
        await expect(sheet).toBeVisible()
        // Only the slide is waited for: the builder is as tall as the window, so
        // its box is not inside the phone's content region.
        await expect.poll(async () => (await sheetState(sheet)).atRest).toBe(true)
        // The builder has no handle; the finger starts on the Design pill (the
        // mode already shown), above the scrolled sections, with room below.
        const design = sheet.getByTestId('report-builder-mode-design')
        // As on a slow phone: there the later commit comes some frames after the request
        const cdp = await page.context().newCDPSession(page)
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
        await acceptedSwipeLeaves(sheet, await centerOf(design), 1)
    })

    test('a swipe down on a builder with a change asks first, and the sheet springs back', async ({
        page,
    }) => {
        await openPhoneReport(page)
        await pressToolbar(page, 'report-edit-open', 'Edit report')
        const sheet = page.getByTestId('report-builder')
        await expect.poll(async () => (await sheetState(sheet)).atRest).toBe(true)
        await sheet.getByTestId('report-builder-title').fill('A title that is not saved')
        const design = sheet.getByTestId('report-builder-mode-design')
        await swipeFrom(page, await centerOf(design), 200)
        const keep = page.getByRole('button', { name: 'Keep editing' })
        await expect(keep).toBeVisible()
        await expect.poll(async () => (await sheetState(sheet)).atRest).toBe(true)
        await keep.click()
        await expect(sheet.getByTestId('report-builder-title')).toHaveValue(
            'A title that is not saved'
        )
    })
})
