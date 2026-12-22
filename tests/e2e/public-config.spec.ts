import { expect, test } from './harness/test'

// Only a browser applies the rules for another origin: the CORS header of the answer and the policy of the page.
test('a page of one server can ask another server if it is TinyCld', async ({
    page,
    startSecondServer,
}) => {
    const other = await startSecondServer()
    await page.goto('/')
    const answer = await page.evaluate(
        async url => (await fetch(url, { credentials: 'omit' })).json(),
        `${other.url}/api/core/public-config`
    )
    expect(answer).toEqual({ product: 'tinycld' })
})

test('the server that a switch opens saves the server that the user left', async ({
    page,
    server,
    startSecondServer,
}) => {
    const other = await startSecondServer()
    await page.goto('/')
    // The link of `switchToServer`, which has no button yet
    await page.evaluate(target => {
        const link = document.createElement('a')
        link.href = `${target}/?from-server=${encodeURIComponent(location.origin)}`
        link.referrerPolicy = 'origin'
        link.click()
    }, other.url)

    // The name of the other server must not stay in the address, where a copied link takes it along
    await expect(page).toHaveURL(`${other.url}/`)
    await expect(page.getByTestId('shell-start')).toBeVisible()
    await expect
        .poll(() => page.evaluate(() => localStorage.getItem('tinycld_servers')))
        .toContain(server.url)
    expect(page.url()).toBe(`${other.url}/`)
})
