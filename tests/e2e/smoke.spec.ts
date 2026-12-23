import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './harness/test'

/** `--field-placeholder` of global.css, as a browser writes a color. */
function placeholderIn(mode: 'light' | 'dark'): string {
    const css = readFileSync(join(import.meta.dirname, '../../global.css'), 'utf8')
    const token = new RegExp(`@variant ${mode} \\{[^}]*--field-placeholder: (\\d+) (\\d+) (\\d+);`)
    const channels = css.match(token)?.slice(1)
    if (channels === undefined) throw new Error(`no --field-placeholder in ${mode} mode`)
    return `rgb(${channels.join(', ')})`
}

test('the app starts with the sign-in form', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('identifier')).toBeVisible()
})

// React removes those of the served page when it draws the document
test('the open page has one charset and one viewport', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('identifier')).toBeVisible()
    await expect(page.locator('head meta[charset="utf-8"]')).toHaveCount(1)
    await expect(page.locator('head meta[name="viewport"]')).toHaveCount(1)
})

test('the first view fills the window, and a color that a script reads follows the theme', async ({
    page,
}) => {
    await page.goto('/')
    const placeholderColor = () =>
        page
            .getByTestId('identifier')
            .evaluate(input => getComputedStyle(input, '::placeholder').color)
    await expect(page.getByTestId('identifier')).toBeVisible()
    const gapBelow = await page.evaluate(() => {
        const view = document.body.firstElementChild
        return window.innerHeight - (view?.getBoundingClientRect().bottom ?? 0)
    })
    expect(gapBelow).toBe(0)

    // The input gets the color from `useThemeColor`, and not from a class
    const [light, dark] = [placeholderIn('light'), placeholderIn('dark')]
    expect(light).not.toBe(dark)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(placeholderColor).toBe(light)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(placeholderColor).toBe(dark)
})

test('a second server has its own address', async ({ server, startSecondServer }) => {
    expect((await startSecondServer()).url).not.toBe(server.url)
})
