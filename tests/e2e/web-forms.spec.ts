/**
 * Web forms from end to end: an owner builds a form under the "Web form" host and publishes it, and a visitor with no
 * account fills the public page. The test reads the stored submissions on the sync socket as the owner.
 */
import { expect, test } from './harness/test'
import {
    answerOfSubmit,
    buildAndPublish,
    CONFIRMATION,
    failureOfSubmit,
    fillAndSend,
    fillForm,
    pickFile,
    RESUME,
    ROLE,
    savePublication,
    sendAndWait,
    submissionsNamed,
    visitAnonymously,
    visitorErrors,
} from './public-form-helpers'

const unique = (name: string) => `${name} ${Date.now()}`

test('a visitor submits a published form with a file', async ({ page, browser, server }) => {
    const visitor = await visitAnonymously(browser, await buildAndPublish(page, 'Contact'))
    const name = unique('Ada')
    await fillAndSend(visitor, name)
    await expect(visitor.getByTestId('web-form-confirmation')).toContainText(CONFIRMATION)
    const rows = await submissionsNamed(server, name)
    expect(rows.map(row => row.files)).toEqual([[RESUME.name]])
    expect(visitorErrors(visitor)).toEqual([])
})

test('a required field shows its error and nothing is sent', async ({ page, browser }) => {
    const visitor = await visitAnonymously(browser, await buildAndPublish(page, 'Required'))
    let posts = 0
    visitor.on('request', request => {
        if (request.method() === 'POST') posts++
    })
    await visitor.getByTestId('form-wizard-next').click()
    await expect(visitor.getByTestId('form-error-summary')).toBeVisible()
    await expect(visitor.getByTestId('web-form-confirmation')).toBeHidden()
    expect(posts).toBe(0)
})

test('a disabled form says it is not available', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Off')
    await page.getByTestId('web-form-enabled').click()
    await savePublication(page)
    const visitor = await visitAnonymously(browser, url)
    await expect(visitor.getByTestId('web-form-gone')).toContainText('This form is not available.')
})

test('proof of work: the form still sends', async ({ page, browser, server }) => {
    const url = await buildAndPublish(page, 'Pow', { pow: true })
    const visitor = await visitAnonymously(browser, url)
    const name = unique('Grace')
    await fillAndSend(visitor, name)
    await expect(visitor.getByTestId('web-form-confirmation')).toBeVisible()
    expect(await submissionsNamed(server, name)).toHaveLength(1)
})

test('Send is off while sending, so a second click sends nothing', async ({
    page,
    browser,
    server,
}) => {
    const visitor = await visitAnonymously(browser, await buildAndPublish(page, 'Double'))
    const name = unique('Double')
    await visitor.getByLabel('Name', { exact: true }).fill(name)
    const send = visitor.getByTestId('form-wizard-next')
    const answer = answerOfSubmit(visitor)
    await send.click()
    // While it sends (at least the minimum fill time of the server), Send is off and says so.
    await expect(send).toBeDisabled()
    await expect(send).toContainText('Sending')
    await send.click({ force: true })
    await answer
    await expect(visitor.getByTestId('web-form-confirmation')).toBeVisible()
    expect(await submissionsNamed(server, name)).toHaveLength(1)
})

test('a file over the field limit is refused before upload', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Big', { cvMaxSizeMb: 1 })
    const visitor = await visitAnonymously(browser, url)
    let posts = 0
    visitor.on('request', request => {
        if (request.method() === 'POST') posts++
    })
    await visitor.getByLabel('Name', { exact: true }).fill('Too Big')
    await pickFile(visitor, {
        name: 'big.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.alloc(2 * 1024 * 1024, 1),
    })
    await visitor.getByTestId('form-wizard-next').click()
    // Named at the field and in the error summary.
    await expect(visitor.getByText(/big\.pdf is larger than 1 MB/)).toHaveCount(2)
    await expect(visitor.getByTestId('web-form-confirmation')).toBeHidden()
    expect(posts).toBe(0)
})

test('a limit that changed after the page opened: the visitor reads the refusal of the server', async ({
    page,
    browser,
}) => {
    const visitor = await visitAnonymously(browser, await buildAndPublish(page, 'Lowered'))
    await visitor.getByLabel('Name', { exact: true }).fill('Too Big')
    // The page has the form already, so it keeps the limit of 10 MB
    await page.getByTestId('web-form-max-upload').fill('1')
    await savePublication(page)
    // The server answers before it reads the file, so the browser still sends most of it when the answer comes
    await pickFile(visitor, {
        name: 'big.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.alloc(8 * 1024 * 1024, 1),
    })
    const refusal = visitor.waitForResponse(response => response.url().includes('/files/'))
    await visitor.getByTestId('form-wizard-next').click()
    expect((await refusal).status()).toBe(413)
    // Named at the field and in the error summary.
    await expect(visitor.getByText(/big\.pdf is larger than 1 MB/)).toHaveCount(2)
    await expect(visitor.getByTestId('web-form-confirmation')).toBeHidden()
})

test('a lost answer: Send again stores one submission and uploads the file one time', async ({
    page,
    browser,
    server,
}) => {
    const visitor = await visitAnonymously(browser, await buildAndPublish(page, 'Lost answer'))
    let uploads = 0
    visitor.on('request', request => {
        if (request.url().includes('/files/')) uploads++
    })
    // The submit reaches the server, and the browser does not get the answer
    await visitor.route(
        '**/submit',
        async route => {
            await route.fetch()
            await route.abort()
        },
        { times: 1 }
    )
    const name = unique('Ann')
    // Not `fillAndSend`: this send gets no answer
    await fillForm(visitor, name)
    const lost = failureOfSubmit(visitor)
    await visitor.getByTestId('form-wizard-next').click()
    await lost
    await expect(visitor.getByText('The server could not be reached.')).toBeVisible()
    await sendAndWait(visitor)
    await expect(visitor.getByText(CONFIRMATION)).toBeVisible()
    expect(uploads).toBe(1)
    expect(await submissionsNamed(server, name)).toHaveLength(1)
})

test('a required choice, number, toggle, checklist and date show their errors and keep their values', async ({
    page,
    browser,
    server,
}) => {
    const url = await buildAndPublish(page, 'Kinds', {
        fields: [
            { ...ROLE, required: true },
            { kind: 'number', label: 'Seats', required: true, min: '0' },
            { kind: 'toggle', label: 'Agree', required: true },
            { kind: 'checklist', label: 'Tasks', required: true },
            { kind: 'date', label: 'Start', required: true },
            { kind: 'text', label: 'Email' },
        ],
    })
    const visitor = await visitAnonymously(browser, url)
    const send = visitor.getByTestId('form-wizard-next')
    const errorOf = (key: string) => visitor.getByTestId(`form-field-${key}-error`)
    const input = (key: string) => visitor.getByTestId(`form-input-${key}`)

    // The browser can fill in a name and an address, and a number gives a number pad
    const nameInput = visitor.getByLabel('Name', { exact: true })
    await expect(nameInput).toHaveAttribute('autocomplete', 'name')
    await expect(input('email')).toHaveAttribute('autocomplete', 'email')
    await expect(input('seats')).toHaveAttribute('inputmode', 'decimal')

    await send.click()
    const keys = ['name', 'role', 'seats', 'agree', 'tasks', 'start']
    for (const key of keys) await expect(errorOf(key)).toContainText('is required')
    await expect(visitor.getByTestId('form-error-summary')).toContainText('Seats is required')
    await expect(nameInput).toHaveAttribute('aria-invalid', 'true')
    await expect(input('seats')).toHaveAttribute('aria-invalid', 'true')

    const name = unique('Kinds')
    await nameInput.fill(name)
    await input('seats').fill('3')
    await input('agree').getByRole('switch').click()
    await input('tasks-new').fill('Pack')
    await input('tasks-new').press('Enter')
    await input('start').fill('2027-03-01')
    await send.click()
    await expect(errorOf('role')).toContainText('Role is required')
    for (const key of keys.filter(key => key !== 'role')) await expect(errorOf(key)).toHaveCount(0)
    await expect(nameInput).toHaveValue(name)
    await expect(input('seats')).toHaveValue('3')
    await expect(input('agree').getByRole('switch')).toBeChecked()
    await expect(visitor.getByText('Pack', { exact: true })).toBeVisible()
    await expect(input('start')).toHaveValue('2027-03-01')

    await visitor.getByLabel('Role: Choose…', { exact: true }).click()
    await visitor.getByRole('menuitem', { name: 'Designer' }).click()
    await sendAndWait(visitor)
    await expect(visitor.getByTestId('web-form-confirmation')).toBeVisible()
    const [row] = await submissionsNamed(server, name)
    expect(row?.answers).toMatchObject({
        role: 'design',
        seats: 3,
        agree: true,
        tasks: [{ text: 'Pack', done: false }],
        start: '2027-03-01',
    })
})

test('the upload shows its progress', async ({ page, browser }) => {
    const visitor = await visitAnonymously(browser, await buildAndPublish(page, 'Progress'))
    await visitor.getByLabel('Name', { exact: true }).fill('Slow')
    await pickFile(visitor, {
        name: 'large.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.alloc(8 * 1024 * 1024, 1),
    })
    const session = await visitor.context().newCDPSession(visitor)
    await session.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: 4 * 1024 * 1024,
    })
    const answer = answerOfSubmit(visitor)
    await visitor.getByTestId('form-wizard-next').click()
    await expect(visitor.getByTestId('form-wizard-next')).toContainText(/Sending… \d+%/)
    await answer
    await expect(visitor.getByTestId('web-form-confirmation')).toBeVisible()
})
