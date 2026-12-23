// The report of a frozen page. The `context` fixture makes it when a test fails.
import { watchFrozenPages } from './harness/frozen-page'
import { expect, test } from './harness/test'

test('a page that answers is not in the report', async ({ page, context }) => {
    const frozenPages = watchFrozenPages(context)
    await page.goto('/')
    const second = await context.newPage()
    await second.close()
    expect(await frozenPages()).toEqual([])
})

test('a page in an endless loop gives its stack', async ({ page, context }) => {
    const frozenPages = watchFrozenPages(context)
    await page.goto('/')
    await page.evaluate(() => {
        const spin = () => {
            for (let turn = 0; turn >= 0; turn = 1);
        }
        setTimeout(function startOfLoop() {
            spin()
        }, 0)
    })
    const [text, ...others] = await frozenPages()
    expect(text).toContain('It runs JavaScript')
    expect(text).toMatch(/at spin .*\n.*turn >= 0[\s\S]*at startOfLoop/)
    expect(others).toEqual([])
})

test('a page that waits in the browser gives the CPU time', async ({ page, context }) => {
    const frozenPages = watchFrozenPages(context)
    await page.goto('/')
    // No answer comes, and the page waits for it with its one thread
    await page.route('**/no-answer', () => {})
    await page.evaluate(() => {
        setTimeout(() => {
            const request = new XMLHttpRequest()
            request.open('GET', '/no-answer', false)
            request.send()
        }, 0)
    })
    const [text] = await frozenPages()
    expect(text).toContain('It runs no JavaScript that can stop')
    expect(text).toMatch(/renderer \d+: \d+ ms/)
})
