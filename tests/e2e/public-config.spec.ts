import { expect, test } from './harness/test'

// The list of saved servers must not be a reason to open this policy: it is what stops a script from sending data out.
test('the policy of a page refuses a request to another server', async ({
    page,
    startSecondServer,
}) => {
    const other = await startSecondServer()
    await page.goto('/')
    const result = await page.evaluate(async url => {
        const violation = new Promise<string>(resolve =>
            document.addEventListener('securitypolicyviolation', event =>
                resolve(`${event.effectiveDirective} ${event.blockedURI}`)
            )
        )
        const answer = await fetch(url).then(
            () => 'answered',
            () => 'refused'
        )
        return { answer, violation: await violation }
    }, `${other.url}/api/core/public-config`)
    expect(result).toEqual({
        answer: 'refused',
        violation: `connect-src ${other.url}/api/core/public-config`,
    })
})

test('a switch opens the other server, which saves the server that the user left', async ({
    page,
    server,
    startSecondServer,
}) => {
    const other = await startSecondServer()
    await page.goto('/')
    // No screen adds a server yet
    await page.evaluate(origin => {
        const state = { servers: [{ origin, label: '' }], active: null }
        localStorage.setItem('tinycld_servers', JSON.stringify({ state, version: 0 }))
    }, other.url)
    await page.reload()
    await page.getByRole('button', { name: new URL(other.url).host }).click()

    // The name of the other server must not stay in the address, where a copied link takes it along
    await expect(page).toHaveURL(`${other.url}/`)
    await expect(page.getByRole('button', { name: new URL(server.url).host })).toBeVisible()
    expect(page.url()).toBe(`${other.url}/`)
})
