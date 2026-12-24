// The browser of the specs draws nothing in advance, and keeps each feature that Playwright sets. An update of Playwright
// can change its list, and an update of Chromium can take the switch away without an error.
import type { Browser } from '@playwright/test'
import { pause } from './harness/answer'
import { BROWSER_ARGS } from './harness/browser-args'
import { expect, test } from './harness/test'

/** The value that acts: the last one on the command line. */
async function switchOf(browser: Browser, name: string): Promise<string[]> {
    const session = await browser.newBrowserCDPSession()
    const { arguments: args } = await session.send('Browser.getBrowserCommandLine')
    await session.detach()
    const start = `--${name}=`
    const value = args.findLast(arg => arg.startsWith(start))
    return value?.slice(start.length).split(',') ?? []
}

test('the browser has the features of Playwright, and one more', async ({ playwright }) => {
    // Chromium tells its command line only with this one
    const TELLS = '--enable-automation'
    const ours = await playwright.chromium.launch({ args: [...BROWSER_ARGS, TELLS] })
    const plain = await playwright.chromium.launch({ args: [TELLS] })
    expect(await switchOf(ours, 'enable-features')).toEqual([
        ...(await switchOf(plain, 'enable-features')),
        'SmallerInterestArea:size_in_pixels/0',
    ])
    const disabled = await switchOf(plain, 'disable-features')
    expect(disabled).not.toEqual([])
    expect(await switchOf(ours, 'disable-features')).toEqual(disabled)
    await ours.close()
    await plain.close()
})

const PANELS = 10
/** Panels with only their left edge in view. Without the switch, Chromium draws the rest of each in advance. */
const PAGE = Array.from({ length: PANELS }, () => {
    const lines = Array.from({ length: 150 }, (_, line) => `<div>Line ${line} of a panel</div>`)
    const style =
        'position:fixed; top:0; right:0; width:512px; height:100%; overflow:auto; will-change:transform; transform:translateX(500px)'
    return `<div style="${style}">${lines.join('')}</div>`
}).join('')

/** The number of parts of the page that the browser draws. */
async function partsDrawn(browser: Browser): Promise<number> {
    const events: { name?: string; ph?: string }[] = []
    const completed = Promise.withResolvers<void>()
    const session = await browser.newBrowserCDPSession()
    session.on('Tracing.dataCollected', ({ value }) => events.push(...value))
    session.on('Tracing.tracingComplete', () => completed.resolve())
    const page = await browser.newPage()
    await session.send('Tracing.start', {
        transferMode: 'ReportEvents',
        traceConfig: { includedCategories: ['cc', 'toplevel'], excludedCategories: ['*'] },
    })
    await page.setContent(PAGE)
    // It waits for the parts in view. The parts in advance come after them.
    await page.screenshot()
    await pause(300)
    await session.send('Tracing.end')
    await completed.promise
    await session.detach()
    await page.close()
    return events.filter(
        ({ name, ph }) => name === 'RasterizerTaskImpl::RunOnWorkerThread' && ph !== 'E'
    ).length
}

test('the browser draws no part of a page in advance', async ({ playwright }) => {
    // With the arguments of the config, as each browser that a spec starts
    const ours = await playwright.chromium.launch()
    const plain = await playwright.chromium.launch({ args: [] })
    // Again when the machine is too busy to draw them in time
    await expect(async () => {
        const drawn = await partsDrawn(ours)
        expect(drawn).toBeGreaterThanOrEqual(PANELS)
        expect(await partsDrawn(plain)).toBeGreaterThanOrEqual(drawn + PANELS)
    }).toPass({ timeout: 15_000 })
    await ours.close()
    await plain.close()
})
