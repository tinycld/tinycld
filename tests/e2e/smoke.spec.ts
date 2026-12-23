import { expect, test } from './harness/test'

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

    // `--field-placeholder` of global.css. The input gets it from `useThemeColor`, and not from a class.
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(placeholderColor).toBe('rgb(148, 163, 184)')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(placeholderColor).not.toBe('rgb(148, 163, 184)')
})

test('a second server has its own address', async ({ server, startSecondServer }) => {
    expect((await startSecondServer()).url).not.toBe(server.url)
})
