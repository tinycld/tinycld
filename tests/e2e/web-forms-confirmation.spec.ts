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
    '# Big news',
    'A **bold** word, [Our site](https://example.com/after) and [Bad](javascript:alert(1)). Press ⌘.',
    '![A pixel](https://example.com/pixel.png)',
    // A form has no app around it: none of these is a link there
    '[App](/a/settings), [Page](pricing), [Topic](help://core:forms) and [Mail](mailto:a@example.com).',
].join('\n\n')

const NOT_FOLLOWED = ['Bad', 'App', 'Page', 'Topic']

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
    // No heading of the owner is above the heading of the page
    await expect(confirmation.getByRole('heading', { level: 2, name: 'Big news' })).toBeVisible()
    await expect(confirmation.getByText('bold', { exact: true })).toHaveCSS('font-weight', /[67]00/)
    await expect(confirmation).not.toContainText('**')
    // The text of a user keeps its signs
    await expect(confirmation).toContainText('Press ⌘.')
    // A picture of another server is not loaded: its text is in its place
    await expect(confirmation.getByText('A pixel', { exact: true })).toBeVisible()

    for (const name of NOT_FOLLOWED) {
        await expect(confirmation).toContainText(name)
        await expect(confirmation.getByRole('link', { name })).toHaveCount(0)
    }
    await expect(confirmation.getByRole('link', { name: 'Mail' })).toHaveCount(1)

    // By the keyboard, in a new tab that cannot reach the form
    const before = visitor.url()
    const site = confirmation.getByRole('link', { name: 'Our site' })
    await site.focus()
    await expect(site).toBeFocused()
    const popup = visitor.waitForEvent('popup')
    await site.press('Enter')
    const opened = await popup
    await expect(opened.getByText('Outside')).toBeVisible()
    // `opener()` of Playwright names the page that opened it also with `noopener`
    expect(await opened.evaluate(() => window.opener === null)).toBe(true)
    expect(visitor.url()).toBe(before)
    expect(dialogs).toEqual([])
    expect(outside).toEqual(['/after'])
    expect(visitorErrors(visitor)).toEqual([])
})

test('a signed-in visitor gets no session from a link of the confirmation', async ({ page }) => {
    const url = await buildAndPublish(page, 'Session')
    await page.getByTestId('web-form-confirmation-input').fill('Go to the [App](/a/settings).')
    await savePublication(page)

    const visitor = await page.context().newPage()
    const session: string[] = []
    visitor.on('request', request => {
        if (request.url().includes('/auth/')) session.push(request.url())
    })
    visitor.on('websocket', socket => session.push(socket.url()))
    // full load: the first load of a public page, in a new tab
    await visitor.goto(url)
    await fillAndSend(visitor, 'Member')
    const before = visitor.url()
    const confirmation = visitor.getByTestId('web-form-confirmation')
    await confirmation.getByText('App').click()
    // Nothing to wait for when all is right: the address gets the time in which a press changes it
    await expect(
        visitor.waitForURL(address => address.href !== before, { timeout: 2000 })
    ).rejects.toThrow()
    expect(session).toEqual([])
})
