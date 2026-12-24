/** The text that a visitor sees after a Send is Markdown. It runs no script and loads nothing from another host. */
import { expect, test } from './harness/test'
import {
    buildAndPublish,
    fillAndSend,
    savePublication,
    visitAnonymously,
    visitorErrors,
} from './public-form-helpers'

const BODY = [
    '## Thank you',
    'A **bold** word, [Our site](https://example.com/after) and [Bad](javascript:alert(1)). Press ⌘.',
    '![A pixel](https://example.com/pixel.png)',
].join('\n\n')

test('the confirmation of a form is Markdown', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Markdown')
    await page.getByTestId('web-form-confirmation-input').fill(BODY)
    await savePublication(page)

    const visitor = await visitAnonymously(browser, url)
    const outside: string[] = []
    await visitor.context().route('https://example.com/**', route => {
        outside.push(new URL(route.request().url()).pathname)
        return route.fulfill({ contentType: 'text/html', body: '<p>Outside</p>' })
    })
    const dialogs: string[] = []
    visitor.on('dialog', dialog => {
        dialogs.push(dialog.message())
        void dialog.dismiss()
    })
    await fillAndSend(visitor, 'Visitor')

    const confirmation = visitor.getByTestId('web-form-confirmation')
    await expect(confirmation.getByRole('heading', { level: 2, name: 'Thank you' })).toBeVisible()
    await expect(confirmation.getByText('bold', { exact: true })).toHaveCSS('font-weight', /[67]00/)
    await expect(confirmation).not.toContainText('**')
    // The text of a user keeps its signs
    await expect(confirmation).toContainText('Press ⌘.')
    // The policy of the page refuses the picture of another host. A visitor sees nothing, a screen reader gets its text
    await expect(confirmation.getByRole('img', { name: 'A pixel' })).toHaveCount(1)

    const before = visitor.url()
    await confirmation.getByText('Bad', { exact: true }).click()
    const popup = visitor.waitForEvent('popup')
    await confirmation.getByText('Our site', { exact: true }).click()
    await expect((await popup).getByText('Outside')).toBeVisible()
    expect(visitor.url()).toBe(before)
    expect(dialogs).toEqual([])
    expect(outside).toEqual(['/after'])
    await visitor.screenshot({ path: 'test-results/web-forms-confirmation.png' })
    // The browser writes that refusal to the console, and nothing else is there
    const refusal = /pixel\.png.*Content Security Policy directive: "img-src/
    expect(visitorErrors(visitor).filter(error => !refusal.test(error))).toEqual([])
    expect(visitorErrors(visitor)).not.toEqual([])
})
