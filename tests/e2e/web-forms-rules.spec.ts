/**
 * The destinations of a web form. A destination is a rule of the organization on "A web form is sent" for one form. The
 * tests use a notification, so no outside service is needed.
 */
import type { Browser, Page } from '@playwright/test'
import { expect, test } from './harness/test'
import { openSettingsItem, PHONE } from './helpers'
import {
    buildAndPublish,
    CONFIRMATION,
    fillAndSend,
    postSubmissions,
    publishForm,
    visitAnonymously,
} from './public-form-helpers'
import { addAction, button, chooseInMenu, param, ruleBuilder, saveRule } from './rules-helpers'

const destinations = (page: Page) => page.getByTestId('web-form-destinations')
const rows = (page: Page) => page.getByTestId('submission-row')
const delivery = (page: Page) => rows(page).locator('[data-testid^="web-form-delivery-"]')
const detail = (page: Page) => page.getByTestId('web-form-submission-detail')
const retry = (page: Page) => detail(page).locator('[data-testid^="web-form-retry-"]')
const openTab = (page: Page, tab: 'publish' | 'submissions') =>
    page.getByTestId(`form-tab-${tab}`).click()

const fillParam = (page: Page, key: string, value: string) =>
    param(page, key).getByRole('textbox').fill(value)

async function newDestination(page: Page) {
    await page.getByTestId('web-form-add-destination').click()
    // The builder opens on the trigger of forms, with this form
    await expect(page.getByTestId('rule-form-picker')).toBeVisible()
}

async function addNotifyDestination(page: Page, title: string) {
    await newDestination(page)
    await addAction(page, 'core:notify')
    await fillParam(page, 'title', title)
    await saveRule(page)
}

/** A real failure with no outside service: `{{missing}}` names no answer, so the email has no address. */
async function addFailingDestination(page: Page) {
    await newDestination(page)
    await addAction(page, 'core:send-email')
    await fillParam(page, 'to', '{{missing}}')
    await fillParam(page, 'subject', 'New lead')
    await fillParam(page, 'body', 'It arrived.')
    await saveRule(page)
}

/** The name of a new destination is the name of its form. */
const nameOfFirstDestination = async (page: Page) => {
    const menu = destinations(page).getByTestId('rule-row-menu').first()
    const label = (await menu.getAttribute('aria-label')) ?? ''
    return label.replace('More actions for ', '')
}

async function send(browser: Browser, url: string, name: string) {
    const visitor = await visitAnonymously(browser, url)
    await fillAndSend(visitor, name)
    await expect(visitor.getByText(CONFIRMATION)).toBeVisible()
    await visitor.context().close()
}

test('a submission reaches its destination, shows as delivered, and other forms are not affected', async ({
    page,
    browser,
    server,
}) => {
    const other = await buildAndPublish(page, 'Other')
    const url = await publishForm(page, 'Leads')
    await addNotifyDestination(page, 'New lead {{fields.name}}')

    await send(browser, other, 'Not Me')
    await send(browser, url, 'Lead Visitor')
    // A run for the other form would be there now too
    await server.jobs.idle()

    await openTab(page, 'submissions')
    await expect(delivery(page)).toHaveText(['1 of 1 delivered'])
    await rows(page).first().click()
    await expect(detail(page).getByTestId('run-result-ok')).toContainText('Send me a notification')
    await page.keyboard.press('Escape')

    await openTab(page, 'publish')
    await chooseInMenu(page, await nameOfFirstDestination(page), 'Run history')
    const runs = page.getByTestId('run-history').getByTestId('rule-run')
    await expect(runs).toHaveCount(1)
})

test('a failed destination shows as not delivered, and retry delivers it after a fix', async ({
    page,
    browser,
}) => {
    const url = await buildAndPublish(page, 'Retry')
    await addFailingDestination(page)
    await send(browser, url, 'Retry Visitor')

    await openTab(page, 'submissions')
    await expect(delivery(page)).toHaveText(['0 of 1 delivered'])

    await openTab(page, 'publish')
    await chooseInMenu(page, await nameOfFirstDestination(page), 'Edit')
    await fillParam(page, 'to', 'lead@example.com')
    await saveRule(page)

    await openTab(page, 'submissions')
    await rows(page).first().click()
    await expect(detail(page).getByText(/^Not delivered ·/)).toBeVisible()
    await retry(page).click()
    await expect(detail(page).getByText(/^Delivered ·/)).toBeVisible()
    await expect(retry(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(delivery(page)).toHaveText(['1 of 1 delivered'])
})

test('a turned-off destination shows Off instead of Retry', async ({ page, browser }) => {
    const url = await buildAndPublish(page, 'Off')
    await addFailingDestination(page)
    await send(browser, url, 'Off Visitor')
    // The job of the run can start after the visitor has the answer, and a rule that is off by then gets no run
    await openTab(page, 'submissions')
    await expect(delivery(page)).toHaveText(['0 of 1 delivered'])

    await openTab(page, 'publish')
    await destinations(page)
        .getByRole('switch', { name: /^Disable / })
        .click()
    await expect(destinations(page).getByRole('switch', { name: /^Enable / })).toBeVisible()

    await openTab(page, 'submissions')
    await expect(delivery(page)).toHaveText(['0 of 1 delivered'])
    await rows(page).first().click()
    await expect(detail(page).getByText('Off', { exact: true })).toBeVisible()
    await expect(retry(page)).toHaveCount(0)
})

// A retry runs a rule again for a record that it ran for, so a destination that never ran has none
test('a destination added later shows no Retry for an earlier submission', async ({
    page,
    browser,
    server,
}) => {
    const url = await buildAndPublish(page, 'Later')
    await send(browser, url, 'Early Visitor')
    // The job of the submission reads the rules when it runs, so it must end before the destination is there
    await server.jobs.idle()
    await addNotifyDestination(page, 'A lead')

    await openTab(page, 'submissions')
    await rows(page).first().click()
    await expect(
        detail(page).getByText(/^This destination did not get this submission/)
    ).toBeVisible()
    await expect(retry(page)).toHaveCount(0)
})

// The builder reads the form's answers as condition fields once the definition of the form loads. Opened from
// Settings → Rules, where the form is not loaded yet, a destination with such a condition must save unchanged.
test('a destination with a condition on a form answer saves again unchanged', async ({ page }) => {
    await buildAndPublish(page, 'Condition')
    await newDestination(page)
    await button(page, /^Field: /).click()
    await page.getByTestId('condition-field-option-fields.name').click()
    await ruleBuilder(page).getByLabel('Condition value').fill('Lead')
    await addAction(page, 'core:notify')
    await fillParam(page, 'title', 'A lead')
    await saveRule(page)
    const name = await nameOfFirstDestination(page)

    await openSettingsItem(page, 'Rules')
    await page.getByTestId('rules-tab-org').click()
    await chooseInMenu(page, name, 'Edit')
    await expect(ruleBuilder(page).getByLabel('Condition value')).toHaveValue('Lead')
    await saveRule(page)
})

test('an auto-reply to a form address needs proof of work, which the builder turns on', async ({
    page,
}) => {
    await buildAndPublish(page, 'Reply')
    // Not saved: it must still be there after the builder closes
    const message = page.getByTestId('web-form-confirmation-input')
    await message.fill('See you soon')
    await newDestination(page)
    await addAction(page, 'core:send-email')
    await fillParam(page, 'to', '{{fields.name}}')
    await fillParam(page, 'subject', 'Thank you')
    await fillParam(page, 'body', 'We have it.')
    await page.getByTestId('rule-builder-save').click()
    // The text shows at the actions, and again beside the buttons
    await expect(
        ruleBuilder(page)
            .getByText(/Turn on "Ask the browser to prove it is not a bot"/)
            .first()
    ).toBeVisible()

    await page.getByTestId('rule-builder-turn-on-pow').click()
    await expect(ruleBuilder(page).getByText('The proof is on. Save the rule.')).toBeVisible()
    await saveRule(page)
    await expect(destinations(page).getByTestId('rule-row')).toBeVisible()
    await expect(message).toHaveValue('See you soon')
    await expect(page.getByTestId('web-form-pow')).toBeChecked()
})

// One call reads the delivery state of the whole page of submissions, not one for each row
test('the submissions list reads delivery status in one request', async ({ page, server }) => {
    const calls: string[] = []
    page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => {
            const frame = JSON.parse(String(payload))
            if (frame.name === 'core.formDeliveries') calls.push(frame.id)
        })
    )
    const url = await buildAndPublish(page, 'Batch')
    // Two visitors in one call, which waits the minimum fill time one time
    const sendTwo = (names: string[]) =>
        postSubmissions(url, names.length, (form, index) => ({
            [form.fields[0].key]: names[index],
        }))
    await sendTwo(['Batch One', 'Batch Two'])
    // Their jobs must end before the destination is there, or it runs for them too
    await server.jobs.idle()
    await addNotifyDestination(page, 'A lead')
    await sendTwo(['Batch Three', 'Batch Four'])
    await openTab(page, 'submissions')
    const delivered = ['1 of 1 delivered', '1 of 1 delivered']
    await expect(delivery(page)).toHaveText(delivered)

    // A fresh load, with each run at its end: a call for each row would send all its calls before the states show
    calls.length = 0
    await page.reload()
    await openTab(page, 'submissions')
    await expect(rows(page)).toHaveCount(4)
    await expect(delivery(page)).toHaveText(delivered)
    expect(calls).toHaveLength(1)
})

test.describe('phone width', () => {
    test('the publish and submissions tabs work at 390×844', async ({ page, browser }) => {
        const url = await buildAndPublish(page, 'Phone')
        await page.setViewportSize(PHONE)
        await addNotifyDestination(page, 'A lead')
        await expect(destinations(page).getByTestId('rule-row')).toBeVisible()
        await send(browser, url, 'Small Screen')

        await openTab(page, 'submissions')
        await expect(delivery(page)).toHaveText(['1 of 1 delivered'])
        await rows(page).first().click()
        await expect(detail(page).getByText(/^Delivered ·/)).toBeVisible()
        const sideways = await detail(page).evaluate(el =>
            [el, ...el.querySelectorAll('*')].some(node => node.scrollWidth > node.clientWidth + 1)
        )
        expect(sideways).toBe(false)
    })
})
