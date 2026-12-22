import { expect, test } from './harness/test'

test('the shell starts', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('shell-start-absent')).toBeVisible()
})

test('a second server has its own address', async ({ server, startSecondServer }) => {
    expect((await startSecondServer()).url).not.toBe(server.url)
})
