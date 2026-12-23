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
