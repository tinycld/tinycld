/**
 * The send of the public page of a form: what the page does while it sends, after an answer that was lost or a refusal,
 * and before anything goes out.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { watchSaves } from './held-writes'
import { login, loginAs, openSettingsItem } from './helpers'
import {
    answerOfSubmit,
    buildAndPublish,
    CONFIRMATION,
    failureOfSubmit,
    pickFile,
    publishDraft,
    publishForm,
    RESUME,
    savePublication,
    sendAndWait,
    submissionsNamed,
    tabTo,
    visitAnonymously,
    visitorErrors,
} from './public-form-helpers'
import { addField, createForm, openFormsSettings, pageKeys, saveForm } from './web-forms-helpers'

const unique = (name: string) => `${name} ${Date.now()}`

const nameOf = (visitor: Page) => visitor.getByLabel('Name', { exact: true })
const sendOf = (visitor: Page) => visitor.getByTestId('form-wizard-next')

function postsOf(visitor: Page): string[] {
    const posts: string[] = []
    visitor.on('request', request => {
        if (request.method() === 'POST') posts.push(new URL(request.url()).pathname)
    })
    return posts
}

test('the page is locked while it sends', async ({ page, browser, server }) => {
    const visitor = await visitAnonymously(browser, await buildAndPublish(page, 'Locked'))
    // An upload that waits for the test
    let release = () => {}
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    await visitor.route('**/files/*', async route => {
        await held
        await route.continue()
    })
    const name = unique('Locked')
    await nameOf(visitor).fill(name)
    await pickFile(visitor, RESUME)
    await sendOf(visitor).click()

    await expect(visitor.getByRole('status')).toHaveText('Sending your answers')
    await nameOf(visitor).click({ force: true })
    await visitor.keyboard.type(' typed during the send')
    await visitor.getByTestId('form-input-cv-remove').click({ force: true })
    await expect(nameOf(visitor)).toHaveValue(name)
    await expect(visitor.getByText(RESUME.name, { exact: true })).toBeVisible()

    const answer = answerOfSubmit(visitor)
    release()
    await answer
    await expect(visitor.getByTestId('web-form-confirmation')).toBeVisible()
    const rows = await submissionsNamed(server, name)
    expect(rows.map(row => row.files)).toEqual([[RESUME.name]])
})

test('a change after a lost answer is stored as a new submission, with its file', async ({
    page,
    browser,
    server,
}) => {
    const visitor = await visitAnonymously(browser, await buildAndPublish(page, 'Corrected'))
    const posts = postsOf(visitor)
    // The submit reaches the server, and the browser does not get the answer
    await visitor.route(
        '**/submit',
        async route => {
            await route.fetch()
            await route.abort()
        },
        { times: 1 }
    )
    const wrong = unique('Wrong')
    const right = unique('Right')
    await nameOf(visitor).fill(wrong)
    await pickFile(visitor, RESUME)
    const lost = failureOfSubmit(visitor)
    await sendOf(visitor).click()
    await lost
    await expect(visitor.getByText('The server could not be reached.')).toBeVisible()

    await nameOf(visitor).fill(right)
    await sendAndWait(visitor)
    await expect(visitor.getByText(CONFIRMATION)).toBeVisible()
    for (const name of [wrong, right]) {
        const rows = await submissionsNamed(server, name)
        expect(rows.map(row => row.files)).toEqual([[RESUME.name]])
    }
    // The file of a submission is its own: it goes up again
    expect(posts.filter(path => path.includes('/files/'))).toHaveLength(2)
})

/** The page asks for its first proof when it loads. The browser lists a request when its answer is there. */
const waitForChallenge = (visitor: Page) =>
    expect
        .poll(() =>
            visitor.evaluate(() =>
                performance.getEntriesByType('resource').some(e => e.name.endsWith('/challenge'))
            )
        )
        .toBe(true)

test('a second Send with no network ends with a text, as the first does', async ({
    page,
    browser,
}) => {
    const url = await buildAndPublish(page, 'Offline', { pow: true })
    const visitor = await visitAnonymously(browser, url)
    await nameOf(visitor).fill('No network')
    await waitForChallenge(visitor)
    await visitor.context().setOffline(true)
    const unreached = visitor.getByText('The server could not be reached.')
    // The page waits the minimum fill time of the form before it sends
    // The page waits the minimum fill time of the form, then asks. It asks for a proof again when the first one was not
    // solved at the Send, and else it posts the answers
    const lost = visitor.waitForEvent('requestfailed', request =>
        /\/(challenge|submit)$/.test(request.url())
    )
    await sendOf(visitor).click()
    await lost
    await expect(unreached).toBeVisible()
    await expect(sendOf(visitor)).toBeEnabled()

    // The first Send used its proof, so this one asks for another. The text goes away while it runs, which can be too
    // short to see, so the request shows that this Send took place
    await Promise.all([
        visitor.waitForEvent('requestfailed', request => request.url().endsWith('/challenge')),
        sendOf(visitor).click(),
    ])
    await expect(unreached).toBeVisible()
    await expect(sendOf(visitor)).toBeEnabled()
    await expect(nameOf(visitor)).toHaveValue('No network')
})

for (const [when, pow] of [
    ['after its load', false],
    ['with proof of work', true],
] as const) {
    test(`a form turned off ${when} says it is not available`, async ({ page, browser }) => {
        const url = await buildAndPublish(page, 'Revoked', { pow })
        const visitor = await visitAnonymously(browser, url)
        await nameOf(visitor).fill('Too late')
        // A first proof that comes after the form is off says it at once, and then there is no Send
        if (pow) await waitForChallenge(visitor)
        await page.getByTestId('web-form-enabled').click()
        await savePublication(page)
        // With proof of work, a Send can ask for a proof again first, and then its refusal is the answer
        const answer = visitor.waitForResponse(response =>
            /\/(challenge|submit)$/.test(response.url())
        )
        await sendOf(visitor).click()
        await answer
        await expect(visitor.getByTestId('web-form-gone')).toHaveText('This form is not available.')
    })
}

test('a 404 is not tried again', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'No challenge', { pow: true })
    const visitor = await browser.newContext().then(context => context.newPage())
    let challenges = 0
    await visitor.route('**/challenge', route => {
        challenges++
        const error = { code: 'form_unavailable', message: 'This form is not available' }
        return route.fulfill({ status: 404, json: { error } })
    })
    // full load: the first load of a public page in a new, anonymous context
    await visitor.goto(url)
    // At once: the challenge of the load says it, before the visitor types
    await expect(visitor.getByTestId('web-form-gone')).toBeVisible()
    expect(challenges).toBe(1)
})

test('the first field with an error takes the focus', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Focus', {
        fields: [{ kind: 'text', label: 'Email', required: true }],
    })
    const visitor = await visitAnonymously(browser, url)
    const email = visitor.getByLabel('Email', { exact: true })
    await sendOf(visitor).click()
    await expect(nameOf(visitor)).toBeFocused()

    // Enter in a field sends too
    await email.fill('a@example.com')
    await email.press('Enter')
    await expect(nameOf(visitor)).toBeFocused()
    await nameOf(visitor).fill('Ann')
    await email.fill('')
    await email.press('Enter')
    await expect(email).toBeFocused()
})

test('only a program can write in the trap field', async ({ page, browser, server }) => {
    await login(page)
    await openFormsSettings(page)
    await createForm(page, unique('Trap'))
    const [first] = await pageKeys(page)
    await addField(page, first, 'text', 'Name')
    await page.getByTestId('form-add-page').click()
    await expect.poll(async () => (await pageKeys(page)).length).toBe(2)
    const [, second] = await pageKeys(page)
    await addField(page, second, 'text', 'Comment')
    await saveForm(page)
    const url = await publishDraft(page)

    // A person with a keyboard. The trap is the first input of the page
    const person = await visitAnonymously(browser, url)
    const trap = person.getByTestId('web-form-hp')
    const comment = person.getByLabel('Comment', { exact: true })
    await expect(nameOf(person)).toBeVisible()
    const focusOf = () => person.evaluate(() => document.activeElement?.getAttribute('data-testid'))
    await trap.evaluate(input => input.focus())
    expect(await focusOf()).not.toBe('web-form-hp')
    await tabTo(person, nameOf(person))
    for (const key of ['Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab']) {
        await person.keyboard.press(key)
        expect(await focusOf()).not.toBe('web-form-hp')
    }
    await tabTo(person, nameOf(person))
    const name = unique('Person')
    await person.keyboard.type(name)
    await person.keyboard.press('Enter')
    await expect(comment).toBeVisible()
    await tabTo(person, comment)
    await person.keyboard.type('by keyboard')
    const answer = answerOfSubmit(person)
    await person.keyboard.press('Enter')
    await answer
    await expect(person.getByTestId('web-form-confirmation')).toBeVisible()
    const rows = await submissionsNamed(server, name)
    expect(rows.map(row => row.answers.comment)).toEqual(['by keyboard'])

    // A program gets the same page, and the server keeps nothing
    const program = await visitAnonymously(browser, url)
    const robot = unique('Robot')
    await nameOf(program).fill(robot)
    await program.getByTestId('web-form-hp').evaluate((input: HTMLInputElement) => {
        input.value = 'filled'
        input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await sendOf(program).click()
    await program.getByLabel('Comment', { exact: true }).fill('by script')
    await sendAndWait(program)
    await expect(program.getByTestId('web-form-confirmation')).toBeVisible()
    expect(await submissionsNamed(server, robot)).toEqual([])
})

test('a path below the address of a form shows the screen of a wrong address', async ({
    page,
    browser,
}) => {
    const url = await buildAndPublish(page, 'Paths')
    const wrong = new URL('/p/forms/wrong', url).href
    for (const address of [`${url}/more`, `${url}/more/still`, wrong]) {
        const visitor = await visitAnonymously(browser, address)
        await expect(visitor.getByTestId('web-form-gone')).toHaveText('This form is not available.')
        await expect(visitor.getByRole('link')).toHaveCount(0)
    }
    // With no token, there is no form either
    const bare = await visitAnonymously(browser, new URL('/p/forms', url).href)
    await expect(bare.getByTestId('web-form-gone')).toBeVisible()
    await expect(bare.getByRole('link')).toHaveCount(0)
})

// The limit of all answers together needs some 90 such texts, so only unit and server tests reach it
test('a long text over its default limit sends nothing', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Long', {
        fields: [{ kind: 'textarea', label: 'Story' }],
    })
    const visitor = await visitAnonymously(browser, url)
    const posts = postsOf(visitor)
    await nameOf(visitor).fill('Long')
    await visitor.getByLabel('Story', { exact: true }).fill('x'.repeat(10_001))
    await sendOf(visitor).click()
    const error = visitor.getByTestId('form-field-story-error')
    await expect(error).toHaveText('Story is too long: at most 10,000 characters')
    expect(posts).toEqual([])
})

test('an empty file is refused before anything is sent', async ({ page, browser }) => {
    const visitor = await visitAnonymously(browser, await buildAndPublish(page, 'Empty'))
    const posts = postsOf(visitor)
    await nameOf(visitor).fill('Empty')
    await pickFile(visitor, { ...RESUME, name: 'empty.pdf', buffer: Buffer.alloc(0) })
    await sendOf(visitor).click()
    await expect(visitor.getByTestId('form-field-cv-error')).toHaveText('This file is empty.')
    expect(posts).toEqual([])
})

test('after Regenerate the old address shows no form and the new one does', async ({
    page,
    browser,
}) => {
    const old = await buildAndPublish(page, 'Again')
    await page.getByTestId('web-form-regenerate').click()
    await page.getByRole('button', { name: 'Regenerate', exact: true }).click()
    const code = page.getByTestId('web-form-embed-code')
    await expect(code).not.toContainText(new URL(old).pathname)
    const fresh = /src="([^"]+\/p\/forms\/[^"]+)"/.exec((await code.textContent()) ?? '')?.[1]

    const gone = await visitAnonymously(browser, old)
    await expect(gone.getByTestId('web-form-gone')).toBeVisible()
    const there = await visitAnonymously(browser, fresh ?? '')
    await expect(nameOf(there)).toBeVisible()
    expect(visitorErrors(there)).toEqual([])
})

test('the theme of the address wins over that of the browser', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Theme')
    const brightness = async (theme: string) => {
        const visitor = await visitAnonymously(browser, `${url}?theme=${theme}`)
        await expect(nameOf(visitor)).toBeVisible()
        // The colour of the text of the label, as one number: low is dark text, on a light page
        return visitor.getByText('Name', { exact: true }).evaluate(el => {
            const canvas = document.createElement('canvas').getContext('2d')
            if (!canvas) throw new Error('no canvas')
            canvas.fillStyle = getComputedStyle(el).color
            canvas.fillRect(0, 0, 1, 1)
            const [red, green, blue] = canvas.getImageData(0, 0, 1, 1).data
            return (red + green + blue) / 3
        })
    }
    expect(await brightness('dark')).toBeGreaterThan(128)
    expect(await brightness('light')).toBeLessThan(128)
})

test('the theme that a signed-in user chose does not reach the page of a form', async ({
    page,
    newMember,
}) => {
    const saves = watchSaves(page)
    // Not the owner, whom the specs share: a theme that another spec chose is no change, and gives no write
    const { email, password } = await newMember('admin')
    await loginAs(page, email, password)
    const url = await publishForm(page, 'Own theme')
    await openSettingsItem(page, 'Appearance')
    await page.getByTestId('theme-dark').click()
    await page.getByTestId('color-theme-forest').click()
    const root = page.locator('html')
    await expect(root).toHaveClass(/\bdark\b/)
    await expect(root).toHaveClass(/\btheme-forest\b/)

    const own = await page.context().newPage()
    await own.emulateMedia({ colorScheme: 'light' })
    // full load: the first load of a public page in a new tab
    await own.goto(url)
    await expect(nameOf(own)).toBeVisible()
    await expect(own.locator('html')).toHaveClass(/\blight\b/)
    await expect(own.locator('html')).not.toHaveClass(/\btheme-forest\b/)
    // full load: the page reads the theme of the address at its load
    await own.goto(`${url}?theme=dark`)
    await expect(nameOf(own)).toBeVisible()
    await expect(own.locator('html')).toHaveClass(/\bdark\b/)

    // The app keeps the choice. The reload shows the copy of the device at once, also when the server got no write
    for (const choice of ['"dark"', '"forest"'])
        await expect.poll(() => saves.join()).toContain(choice)
    await page.reload()
    await expect(root).toHaveClass(/\bdark\b/)
    await expect(root).toHaveClass(/\btheme-forest\b/)
})
