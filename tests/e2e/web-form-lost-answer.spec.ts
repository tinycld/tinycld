/** A second press after a save of a new form, a copy or a link that got no answer. The specs hold the write of the page. */
import type { Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { holdWrites } from './held-writes'
import { login } from './helpers'
import { savePublication } from './public-form-helpers'
import { answerPrompt, createForm, formIdOf, formRow, openFormsSettings } from './web-forms-helpers'

const NO_ANSWER = 'The server did not answer. Your change may be saved: look before you try again.'

const LOSSES = [
    { lost: 'answer', isStored: true },
    { lost: 'save', isStored: false },
]

const unique = (name: string) => `${name} ${test.info().workerIndex}-${Date.now()}`

async function openList(page: Page) {
    const writes = await holdWrites(page)
    await login(page)
    await openFormsSettings(page)
    /** The next write gets no answer, and the writes after it go to the server again. */
    const lose = async (isStored: boolean, press: () => Promise<void>) => {
        writes.start()
        await press()
        if (isStored) await writes.loseAnswer()
        else await writes.loseWrite()
        writes.stop()
        await expect(page.getByText(NO_ANSWER)).toBeVisible()
    }
    return { lose }
}

const nameInput = (page: Page) => page.getByRole('textbox', { name: 'New form', exact: true })

async function duplicate(page: Page, id: string) {
    await page.getByTestId(`forms-menu-${id}`).click()
    await page.getByTestId(`forms-duplicate-${id}`).click()
}

async function backToList(page: Page) {
    await expect(page.getByTestId('form-editor')).toBeVisible()
    await page.getByTestId('form-back').click()
    await expect(page.getByTestId('forms-new')).toBeVisible()
}

for (const { lost, isStored } of LOSSES) {
    test(`a second press after a lost ${lost} makes one form, with the newest name`, async ({
        page,
    }) => {
        const { lose } = await openList(page)
        const first = unique(`Lost ${lost} first`)
        const newest = unique(`Lost ${lost} newest`)
        await page.getByTestId('forms-new').click()
        await nameInput(page).fill(first)
        await lose(isStored, () => nameInput(page).press('Enter'))
        await answerPromptAgain(page, newest)
        await backToList(page)
        await expect(formRow(page, newest)).toHaveCount(1)
        await expect(formRow(page, first)).toHaveCount(0)
    })

    test(`a second duplicate after a lost ${lost} makes one copy`, async ({ page }) => {
        const { lose } = await openList(page)
        const source = unique(`Source of lost ${lost}`)
        await createForm(page, source)
        await backToList(page)
        const id = await formIdOf(page, source)
        await lose(isStored, () => duplicate(page, id))
        await duplicate(page, id)
        await backToList(page)
        await expect(formRow(page, `${source} copy`)).toHaveCount(1)
    })

    test(`a second save after a lost ${lost} makes one link, and keeps the typed text`, async ({
        page,
    }) => {
        const { lose } = await openList(page)
        await createForm(page, unique('Link'))
        await page.getByTestId('form-tab-publish').click()
        const message = page.getByTestId('web-form-confirmation-input')
        const days = page.getByTestId('web-form-retention')
        await message.fill('First words')
        await days.fill('30')
        await lose(isStored, () => page.getByTestId('web-form-save').click())
        await expect(message).toHaveValue('First words')
        await expect(days).toHaveValue('30')

        await message.fill('Newest words')
        await days.fill('90')
        await savePublication(page)
        await expect(page.getByTestId('web-form-embed-code')).toBeVisible()
        await page.reload()
        await page.getByTestId('form-tab-publish').click()
        await expect(message).toHaveValue('Newest words')
        await expect(days).toHaveValue('90')
    })

    test(`the old value that the user puts back after a lost ${lost} is saved`, async ({
        page,
    }) => {
        const { lose } = await openList(page)
        await createForm(page, unique('Put back'))
        await page.getByTestId('form-tab-publish').click()
        const days = page.getByTestId('web-form-retention')
        await savePublication(page)
        await expect(page.getByTestId('web-form-embed-code')).toBeVisible()
        await expect(days).toHaveValue('90')
        await days.fill('30')
        await lose(isStored, () => page.getByTestId('web-form-save').click())

        await days.fill('90')
        // With the value of the row that the page has, it is still a change
        await expect(page.getByTestId('web-form-save')).toBeEnabled()
        await savePublication(page)
        // What the server has, and not what this page believes
        await page.reload()
        await page.getByTestId('form-tab-publish').click()
        await expect(days).toHaveValue('90')
    })
}

test('a new name after a cancel makes its own form', async ({ page }) => {
    const { lose } = await openList(page)
    const canceled = unique('Canceled')
    const next = unique('Next')
    await page.getByTestId('forms-new').click()
    await nameInput(page).fill(canceled)
    await lose(true, () => nameInput(page).press('Enter'))
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    await expect(nameInput(page)).toBeHidden()
    await createForm(page, next)
    await backToList(page)
    await expect(formRow(page, canceled)).toHaveCount(1)
    await expect(formRow(page, next)).toHaveCount(1)
})

test('leaving after a lost answer does not say that the link is not saved', async ({ page }) => {
    const { lose } = await openList(page)
    await createForm(page, unique('Leave'))
    await page.getByTestId('form-tab-publish').click()
    await page.getByTestId('web-form-confirmation-input').fill('My words')
    await lose(false, () => page.getByTestId('web-form-save').click())
    await page.getByTestId('form-back').click()
    const question = page.getByRole('dialog')
    await expect(question).toContainText('may be saved already')
    await expect(question).not.toContainText('not saved')
})

/** The dialog stayed open, and its input can have lost the focus to the message. */
async function answerPromptAgain(page: Page, value: string) {
    await nameInput(page).click()
    await answerPrompt(page, 'New form', value)
}
