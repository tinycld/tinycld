// The report of a frozen page. The `context` fixture writes it, with `attachFrozenPages`, for a test whose status is not
// the expected one. A test of that kind would make the run red, so the last tests call the function with a status of
// their own.
import { readFile } from 'node:fs/promises'
import type { BrowserContext, Page } from '@playwright/test'
import { attachFrozenPages, watchFrozenPages } from './harness/frozen-page'
import { expect, test } from './harness/test'

/** Starts a loop that only a cookie ends: a page in a loop takes nothing else from outside. */
const startLoop = (page: Page) =>
    page.evaluate(() => {
        const spin = () => {
            for (let turn = 0; turn >= 0; turn = 1) if (document.cookie.includes('stop')) return
        }
        setTimeout(function startOfLoop() {
            spin()
        }, 0)
    })

/** Makes the page wait in the browser, with its one thread, for an answer that does not come. */
async function startWait(page: Page) {
    await page.route('**/no-answer', () => {})
    await page.evaluate(() => {
        setTimeout(() => {
            const request = new XMLHttpRequest()
            request.open('GET', '/no-answer', false)
            request.send()
        }, 0)
    })
}

test('a page that answers is not in the report', async ({ page, context }) => {
    const frozenPages = watchFrozenPages(context)
    await page.goto('/')
    const second = await context.newPage()
    await second.close()
    expect(await frozenPages()).toEqual([])
})

test('a page in an endless loop gives its stack, and goes on after it', async ({
    page,
    context,
    server,
}) => {
    const frozenPages = watchFrozenPages(context)
    await page.goto('/')
    await startLoop(page)
    const [text, ...others] = await frozenPages()
    expect(text).toContain('It runs JavaScript')
    expect(text).toMatch(/at spin .*\n.*turn >= 0[\s\S]*at startOfLoop/)
    expect(others).toEqual([])
    await context.addCookies([{ name: 'stop', value: '1', url: server.url }])
    expect(await page.evaluate(() => 1)).toBe(1)
})

test('a page that waits in the browser gives the CPU time', async ({ page, context }) => {
    const frozenPages = watchFrozenPages(context)
    await page.goto('/')
    await startWait(page)
    const [text] = await frozenPages()
    expect(text).toContain('It runs no JavaScript that can stop')
    expect(text).toMatch(/renderer \d+: \d+ ms/)
})

test('a page that froze before its debugger was on gives a line and the CPU time', async ({
    page,
    context,
}) => {
    await page.goto('/')
    await startLoop(page)
    const [text] = await watchFrozenPages(context)()
    expect(text).toContain('It froze before its debugger was on')
    expect(text).toMatch(/renderer \d+: \d+ ms/)
})

test('a browser that does not tell the CPU time leaves the stacks of the other pages', async ({
    page,
    context,
}) => {
    const silent: BrowserContext = Object.create(context, {
        browser: { value: () => ({ newBrowserCDPSession: () => new Promise(() => {}) }) },
    })
    const frozenPages = watchFrozenPages(silent)
    await page.goto('/')
    const second = await context.newPage()
    await second.goto('/')
    await startWait(page)
    await startLoop(second)
    const texts = (await frozenPages()).join('\n')
    expect(texts).toContain('The CPU use is not known.')
    expect(texts).toContain('at spin')
})

test.describe('the file of the report', () => {
    /** A test that ended with this status, and its attachments. */
    function endedTest(status: 'passed' | 'timedOut') {
        const attached: string[] = []
        const info = {
            status,
            expectedStatus: 'passed' as const,
            outputPath: (name: string) => test.info().outputPath(name),
            attach: async (name: string, { path = '' }: { path?: string } = {}) => {
                attached.push(`${name}: ${await readFile(path, 'utf8')}`)
            },
        }
        return { info, attached }
    }

    test('has each frozen page of a failed test', async () => {
        const { info, attached } = endedTest('timedOut')
        await attachFrozenPages(info, async () => ['one', 'two'])
        expect(attached).toEqual(['frozen-page: one\n\ntwo'])
    })

    test('is not there when no page is frozen', async () => {
        const { info, attached } = endedTest('timedOut')
        await attachFrozenPages(info, async () => [])
        expect(attached).toEqual([])
    })

    test('is not there for a test that passed, and nobody looks at its pages', async () => {
        const { info, attached } = endedTest('passed')
        await attachFrozenPages(info, () => Promise.reject(new Error('it looked at the pages')))
        expect(attached).toEqual([])
    })
})
