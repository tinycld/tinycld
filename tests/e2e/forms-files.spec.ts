// The file field of a record of a form host. The page is `/a/formsstub` of the fixture package: its widgets have the files
// of the host, and each test builds a form with a file field of its own.
import type { Locator, Page } from '@playwright/test'
import {
    addLine,
    cell,
    createOrder,
    openOrder,
    pickItem,
    rowIds,
    startOrder,
    uniqueRecord,
} from './forms-helpers'
import { expect, test } from './harness/test'
import { holdWrites, watchSaves } from './held-writes'
import { layoutSizeOf, login, navigateToPackage, PHONE } from './helpers'
import {
    addField,
    createForm,
    openFormsSettings,
    pageKeys,
    pick,
    propControl,
    saveForm,
} from './web-forms-helpers'

interface FileForm {
    isRequired?: boolean
    isMultiple?: boolean
    host?: 'formsstub:widget' | 'formsstub:order'
    /** The accepted types, as the builder takes them. */
    accept?: string
}

/** A form of a host of the fixture with the file field `attachment`. */
async function buildForm(
    page: Page,
    { isRequired, isMultiple, host = 'formsstub:widget', accept }: FileForm = {}
) {
    const name = uniqueRecord('Files')
    await openFormsSettings(page, host)
    await createForm(page, name)
    const [firstPage = ''] = await pageKeys(page)
    await addField(page, firstPage, 'file', 'Attachment')
    if (isRequired) await propControl(page, 'required').click()
    if (isMultiple) await propControl(page, 'multiple').click()
    if (accept) await propControl(page, 'acceptText').fill(accept)
    await saveForm(page)
    return name
}

const textFile = (name: string, content = 'a note') => ({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(content),
})

/** A form whose rule hides the file field while the notes say `hide`. */
async function buildHidingForm(page: Page) {
    const name = await buildForm(page)
    await page.getByTestId('form-tab-rules').click()
    await page.getByTestId('form-rule-add').click()
    await page.getByTestId('form-cond-add-0').click()
    await pick(page, 'form-cond-field-0-0', 'notes')
    await page.getByRole('textbox', { name: 'Condition value' }).fill('hide')
    await page.getByTestId('form-action-add-0').click()
    await pick(page, 'form-action-target-0-0', 'attachment')
    await pick(page, 'form-action-kind-0-0', 'hide')
    await saveForm(page)
    return name
}

/** 8 MB, so that a slow upload shows its progress */
const BIG = { name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(8 << 20) }

const field = (page: Page) => page.getByTestId('form-field-attachment')
const progress = (page: Page) => field(page).getByRole('progressbar')
const part = (page: Page, name: string) => page.getByTestId(`form-input-attachment-${name}`)

async function choose(
    page: Page,
    files: ReturnType<typeof textFile> | ReturnType<typeof textFile>[]
) {
    const chooser = page.waitForEvent('filechooser')
    await part(page, 'pick').click()
    await (await chooser).setFiles(files)
}

/** A slow line to the server, for the upload only: the browser measures what it sends. */
async function slowUploads(page: Page) {
    const session = await page.context().newCDPSession(page)
    const send = (uploadThroughput: number) =>
        session.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: 0,
            downloadThroughput: -1,
            uploadThroughput,
        })
    await send(1 << 20)
    return () => send(-1)
}

async function startWidget(page: Page, form: string, name: string) {
    await navigateToPackage(page, 'formsstub')
    await page.getByTestId('formsstub-widget-new').click()
    await page.getByRole('radio', { name: form, exact: true }).click()
    await page.getByTestId('form-input-name').fill(name)
    await expect(part(page, 'pick')).toBeVisible()
}

async function create(page: Page) {
    await page.getByTestId('formsstub-widget-create').click()
    await expect(page.getByTestId('formsstub-widget-create')).toHaveCount(0)
}

async function openWidget(page: Page, name: string) {
    await page.getByTestId('formsstub-widget-list').getByText(name, { exact: true }).click()
    await expect(page.getByTestId('form-input-name')).toHaveValue(name)
    await expect(field(page)).toBeVisible()
}

/** A new form, and a widget of it that is open. */
async function openNewWidget(page: Page, options: FileForm = {}) {
    const form = await buildForm(page, options)
    const name = uniqueRecord('Widget')
    await startWidget(page, form, name)
    await create(page)
    await openWidget(page, name)
    return name
}

/** What the server has, as a new load of the page shows it. */
async function reopen(page: Page, name: string) {
    await page.reload()
    await openWidget(page, name)
}

async function expectFiles(page: Page, names: string[]) {
    await expect(field(page).locator('[data-testid="form-input-attachment-open"]')).toHaveText(
        names
    )
}

const open = (page: Page, name: string): Locator =>
    field(page).getByRole('button', { name: `Open ${name}`, exact: true })

test('a file field shows the progress of the upload, then the file', async ({ page }) => {
    await login(page)
    const name = await openNewWidget(page)
    const restore = await slowUploads(page)
    await choose(page, BIG)
    await expect(progress(page)).toHaveAttribute('aria-valuenow', /^[1-9]\d?$/)
    // The rest of the 8 MB goes at full speed
    await restore()
    await expectFiles(page, ['big.bin'])
    await expect(progress(page)).toHaveCount(0)
    await reopen(page, name)
    await expectFiles(page, ['big.bin'])
})

test('cancel stops the upload and leaves no row', async ({ page }) => {
    await login(page)
    const name = await openNewWidget(page)
    const restore = await slowUploads(page)
    await choose(page, BIG)
    await expect(progress(page)).toBeVisible()
    await part(page, 'cancel').click()
    await expect(progress(page)).toHaveCount(0)
    await expectFiles(page, [])
    await expect(part(page, 'pick')).toBeEnabled()
    await restore()
    await reopen(page, name)
    await expectFiles(page, [])
})

test('a new file in a single field takes the place of the old one', async ({ page }) => {
    await login(page)
    const name = await openNewWidget(page)
    await choose(page, textFile('first.txt'))
    await expectFiles(page, ['first.txt'])
    await choose(page, textFile('second.txt'))
    await expectFiles(page, ['second.txt'])

    // A save of the form after it does not take the old value back
    const renamed = uniqueRecord('Renamed')
    await page.getByTestId('form-input-name').fill(renamed)
    await page.getByTestId('formsstub-widget-save').click()
    await expect(page.getByTestId('formsstub-widget-list')).toContainText(renamed)
    await expect(page.getByTestId('formsstub-widget-save')).toBeEnabled()
    await reopen(page, renamed)
    await expectFiles(page, ['second.txt'])
    expect(renamed).not.toBe(name)
})

test('Cancel of a create makes no record, and the file stays chosen', async ({ page }) => {
    await login(page)
    const form = await buildForm(page)
    const name = uniqueRecord('Widget')
    await startWidget(page, form, name)
    await choose(page, BIG)
    const restore = await slowUploads(page)
    await page.getByTestId('formsstub-widget-create').click()
    await expect(progress(page)).toBeVisible()
    await part(page, 'cancel').click()
    await restore()
    await expect(progress(page)).toHaveCount(0)
    await expect(field(page)).toContainText('big.bin')
    await expect(page.getByTestId('toast-card')).toHaveCount(0)
    await expect(page.getByTestId('formsstub-widget-list')).not.toContainText(name)
    await create(page)
    await openWidget(page, name)
    await expectFiles(page, ['big.bin'])
})

test('an upload that fails names the reason and keeps the old file', async ({ page }) => {
    await login(page)
    const name = await openNewWidget(page)
    await choose(page, textFile('first.txt'))
    await expectFiles(page, ['first.txt'])

    await page.route('**/api/files', route =>
        route.fulfill({ status: 507, json: { error: { code: 'no_space', message: 'full' } } })
    )
    await choose(page, textFile('second.txt'))
    await expect(field(page)).toContainText('The server has no space left for this file.')
    await expectFiles(page, ['first.txt'])

    await page.unroute('**/api/files')
    await part(page, 'retry').click()
    await expectFiles(page, ['second.txt'])
    await expect(field(page)).not.toContainText('no space')
    await reopen(page, name)
    await expectFiles(page, ['second.txt'])
})

test('a pick after a failed upload keeps the files that failed', async ({ page }) => {
    await login(page)
    const name = await openNewWidget(page, { isMultiple: true })
    await page.route('**/api/files', route =>
        route.fulfill({ status: 507, json: { error: { code: 'no_space', message: 'full' } } })
    )
    await choose(page, [textFile('one.txt'), textFile('two.txt')])
    await expect(field(page)).toContainText('The server has no space left for this file.')

    await page.unroute('**/api/files')
    await choose(page, textFile('three.txt'))
    await expectFiles(page, ['one.txt', 'two.txt', 'three.txt'])
    await reopen(page, name)
    await expectFiles(page, ['one.txt', 'two.txt', 'three.txt'])
})

test('a refused file is named, and does not stop the files that come after it', async ({
    page,
}) => {
    await login(page)
    const name = await openNewWidget(page, { isMultiple: true, accept: '.txt' })
    const picture = { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('png') }
    await choose(page, picture)
    await expect(field(page)).toContainText('photo.png is not an accepted type')
    // No second try can send it
    // No second try can send it
    await expect(part(page, 'retry')).toHaveCount(0)
    await choose(page, textFile('one.txt'))
    await expectFiles(page, ['one.txt'])
    await expect(field(page)).not.toContainText('photo.png')

    // Only the server knows its limit: its refusal comes for one file of the two
    await page.route('**/api/files', route => {
        if (route.request().headers()['x-file-name'] !== 'big.txt') return route.continue()
        return route.fulfill({
            status: 413,
            json: { error: { code: 'too_large', message: 'big' } },
        })
    })
    await choose(page, [textFile('two.txt'), textFile('big.txt')])
    await expectFiles(page, ['one.txt', 'two.txt'])
    await expect(field(page)).toContainText('big.txt: This file is too large.')
    await choose(page, textFile('three.txt'))
    await expectFiles(page, ['one.txt', 'two.txt', 'three.txt'])

    // A second try after a failure of the network keeps the name of the refused one
    await page.route('**/api/files', route =>
        route.fulfill({ status: 507, json: { error: { code: 'no_space', message: 'full' } } })
    )
    await choose(page, [textFile('four.txt'), picture])
    await expect(field(page)).toContainText('four.txt: The server has no space left')
    await expect(field(page)).toContainText('photo.png is not an accepted type')
    await page.unroute('**/api/files')
    await part(page, 'retry').click()
    await expectFiles(page, ['one.txt', 'two.txt', 'three.txt', 'four.txt'])
    await expect(field(page)).toContainText('photo.png is not an accepted type')
    await part(page, 'discard').click()
    await expect(field(page)).not.toContainText('photo.png')
    await reopen(page, name)
    await expectFiles(page, ['one.txt', 'two.txt', 'three.txt', 'four.txt'])
})

const PICTURE = { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('png') }

test('a cancel of an upload still names the files that were refused', async ({ page }) => {
    await login(page)
    await openNewWidget(page, { isMultiple: true, accept: '.bin' })
    await slowUploads(page)
    await choose(page, [PICTURE, BIG])
    await expect(progress(page)).toBeVisible()
    await part(page, 'cancel').click()
    await expect(field(page)).toContainText('photo.png is not an accepted type')
    await expect(part(page, 'retry')).toHaveCount(0)
    await expectFiles(page, [])
})

test('a failure after the user left the record names the refused files too', async ({ page }) => {
    await login(page)
    await openNewWidget(page, { isMultiple: true, accept: '.txt' })
    let release = () => {}
    const left = new Promise<void>(resolve => {
        release = resolve
    })
    await page.route('**/api/files', async route => {
        await left
        await route.fulfill({
            status: 507,
            json: { error: { code: 'no_space', message: 'full' } },
        })
    })
    await choose(page, [PICTURE, textFile('one.txt')])
    await expect(progress(page)).toBeVisible()
    await page.getByTestId('formsstub-widget-new').click()
    await expect(page.getByTestId('formsstub-widget-create')).toBeVisible()
    release()
    const toasts = page.getByTestId('toast-card')
    await expect(toasts.filter({ hasText: 'The server has no space left' })).toBeVisible()
    await expect(toasts.filter({ hasText: 'photo.png is not an accepted type' })).toBeVisible()
})

test('a lost answer makes no second file', async ({ page }) => {
    const writes = await holdWrites(page)
    await login(page)
    const name = await openNewWidget(page, { isMultiple: true })
    writes.start()
    await choose(page, textFile('once.txt'))
    await writes.loseAnswer()
    writes.stop()
    await part(page, 'retry').click()
    await expect(part(page, 'retry')).toHaveCount(0)
    await expectFiles(page, ['once.txt'])
    await reopen(page, name)
    await expectFiles(page, ['once.txt'])
})

test('a file of a new record is stored with it, also after a lost answer', async ({ page }) => {
    const writes = await holdWrites(page)
    await login(page)
    const form = await buildForm(page, { isRequired: true, isMultiple: true })
    const name = uniqueRecord('Widget')
    await startWidget(page, form, name)

    await page.getByTestId('formsstub-widget-create').click()
    await expect(field(page)).toContainText('Attachment is required')
    // The name says what the button does, and to which field
    await expect(part(page, 'pick')).toHaveAccessibleName('Add files, Attachment')

    await choose(page, [textFile('a.txt'), textFile('b.txt')])
    writes.start()
    await page.getByTestId('formsstub-widget-create').click()
    await writes.loseAnswer()
    writes.stop()
    await expect(page.getByTestId('formsstub-widget-create')).toBeEnabled()
    await create(page)

    await openWidget(page, name)
    await expectFiles(page, ['a.txt', 'b.txt'])
    await reopen(page, name)
    await expectFiles(page, ['a.txt', 'b.txt'])
})

test('a second Create after a lost answer keeps the file that another person added', async ({
    page,
    browser,
}) => {
    const writes = await holdWrites(page)
    await login(page)
    const form = await buildForm(page, { isMultiple: true })
    const name = uniqueRecord('Widget')
    await startWidget(page, form, name)
    await choose(page, textFile('mine.txt'))
    writes.start()
    await page.getByTestId('formsstub-widget-create').click()
    await writes.loseAnswer()
    writes.stop()
    await expect(page.getByTestId('formsstub-widget-create')).toBeEnabled()

    const context = await browser.newContext()
    const other = await context.newPage()
    await login(other)
    await navigateToPackage(other, 'formsstub')
    await openWidget(other, name)
    await choose(other, textFile('theirs.txt'))
    await expectFiles(other, ['mine.txt', 'theirs.txt'])
    await context.close()

    const renamed = uniqueRecord('Renamed')
    await page.getByTestId('form-input-name').fill(renamed)
    await create(page)
    await openWidget(page, renamed)
    await expectFiles(page, ['mine.txt', 'theirs.txt'])
    await reopen(page, renamed)
    await expectFiles(page, ['mine.txt', 'theirs.txt'])
})

test('another file after a lost answer takes the place of the one that was stored', async ({
    page,
}) => {
    const writes = await holdWrites(page)
    await login(page)
    const form = await buildForm(page)
    const name = uniqueRecord('Widget')
    await startWidget(page, form, name)
    await choose(page, textFile('first.txt'))
    writes.start()
    await page.getByTestId('formsstub-widget-create').click()
    await writes.loseAnswer()
    writes.stop()
    await expect(page.getByTestId('formsstub-widget-create')).toBeEnabled()
    // The server has the record and first.txt, which the next save must read to remove it
    await choose(page, textFile('second.txt'))
    await create(page)
    await openWidget(page, name)
    await expectFiles(page, ['second.txt'])
    await reopen(page, name)
    await expectFiles(page, ['second.txt'])
})

test('a file added after a lost answer is stored once, also when the next answer is lost too', async ({
    page,
}) => {
    const writes = await holdWrites(page)
    await login(page)
    const form = await buildForm(page, { isMultiple: true })
    const name = uniqueRecord('Widget')
    await startWidget(page, form, name)
    const createLost = async () => {
        writes.start()
        await page.getByTestId('formsstub-widget-create').click()
        await writes.loseAnswer()
        writes.stop()
        await expect(page.getByTestId('formsstub-widget-create')).toBeEnabled()
    }
    await createLost()
    await choose(page, textFile('later.txt'))
    await createLost()
    // The server has the row of the file, which no rule lets a user update
    await create(page)
    await openWidget(page, name)
    await expectFiles(page, ['later.txt'])
    await reopen(page, name)
    await expectFiles(page, ['later.txt'])
})

for (const isMultiple of [true, false]) {
    test(`a file that another person takes away after a lost answer leaves the form, multiple: ${isMultiple}`, async ({
        page,
        browser,
    }) => {
        const writes = await holdWrites(page)
        await login(page)
        const form = await buildForm(page, { isMultiple })
        const name = uniqueRecord('Widget')
        await startWidget(page, form, name)
        const mine = isMultiple
            ? [textFile('gone.txt'), textFile('kept.txt')]
            : textFile('gone.txt')
        await choose(page, mine)
        writes.start()
        await page.getByTestId('formsstub-widget-create').click()
        await writes.loseAnswer()
        writes.stop()
        await expect(page.getByTestId('formsstub-widget-create')).toBeEnabled()

        const context = await browser.newContext()
        const other = await context.newPage()
        await login(other)
        await navigateToPackage(other, 'formsstub')
        await openWidget(other, name)
        if (isMultiple) {
            await field(other).getByRole('button', { name: 'Remove gone.txt', exact: true }).click()
            await expectFiles(other, ['kept.txt'])
        } else {
            await choose(other, textFile('theirs.txt'))
            await expectFiles(other, ['theirs.txt'])
        }
        await context.close()

        // The next Create has something to write to the field or to the record
        if (isMultiple) await choose(page, textFile('new.txt'))
        else await page.getByTestId('form-input-notes').fill('later')
        await page.getByTestId('formsstub-widget-create').click()
        await expect(
            page.getByText('Another person removed gone.txt from Attachment.', { exact: false })
        ).toBeVisible()
        await expect(field(page)).not.toContainText('gone.txt')
        await create(page)

        await openWidget(page, name)
        await expectFiles(page, isMultiple ? ['kept.txt', 'new.txt'] : ['theirs.txt'])
    })
}

test('a field that a rule hides keeps its files', async ({ page }) => {
    await login(page)
    const form = await buildHidingForm(page)
    const name = uniqueRecord('Widget')
    await startWidget(page, form, name)
    await choose(page, textFile('kept.txt'))
    await create(page)
    await openWidget(page, name)
    await expectFiles(page, ['kept.txt'])

    await page.getByTestId('form-input-notes').fill('hide')
    await expect(field(page)).toHaveCount(0)
    const renamed = uniqueRecord('Renamed')
    await page.getByTestId('form-input-name').fill(renamed)
    await page.getByTestId('formsstub-widget-save').click()
    await expect(page.getByTestId('formsstub-widget-list')).toContainText(renamed)
    await page.reload()
    await page.getByTestId('formsstub-widget-list').getByText(renamed, { exact: true }).click()
    await expect(page.getByTestId('form-input-notes')).toHaveValue('hide')
    await expect(field(page)).toHaveCount(0)
    await page.getByTestId('form-input-notes').fill('')
    await expectFiles(page, ['kept.txt'])
})

test('a create with files and lines is one write, also after a lost answer', async ({ page }) => {
    const writes = await holdWrites(page)
    const saves = watchSaves(page)
    await login(page)
    const form = await buildForm(page, { isMultiple: true, host: 'formsstub:order' })
    const name = uniqueRecord('Order')
    await navigateToPackage(page, 'formsstub')
    await startOrder(page, name)
    await page.getByRole('radio', { name: form, exact: true }).click()
    const first = await addLine(page)
    await pickItem(page, first, 'widget')
    await cell(page, first, 'qty').fill('1')
    await choose(page, textFile('first.txt'))

    writes.start()
    await page.getByTestId('formsstub-order-create').click()
    await writes.loseAnswer()
    writes.stop()
    await expect(page.getByTestId('formsstub-order-create')).toBeEnabled()

    // The server has the order. The next save adds what is new, lines and files together
    const renamed = uniqueRecord('Renamed order')
    await page.getByTestId('form-input-name').fill(renamed)
    const second = await addLine(page)
    await pickItem(page, second, 'gadget')
    await cell(page, second, 'qty').fill('2')
    await choose(page, textFile('second.txt'))
    saves.length = 0
    await createOrder(page)

    expect(saves).toHaveLength(1)
    const ops = JSON.parse(saves[0] ?? '[]') as { collection: string; row?: object }[]
    const inserted = (collection: string) => ops.filter(op => op.collection === collection)
    expect(inserted('formsstub/order_lines')).toHaveLength(1)
    // `copyColumns` of the host gives each new row of a file the name of the order
    expect(inserted('formsstub/order_files')).toMatchObject([
        { row: { name: 'second.txt', order_name: renamed } },
    ])

    await page.reload()
    await openOrder(page, renamed)
    await expect.poll(() => rowIds(page)).toEqual([first, second])
    await expectFiles(page, ['first.txt', 'second.txt'])
})

test('the last file of a required field stays', async ({ page }) => {
    await login(page)
    const form = await buildForm(page, { isRequired: true })
    const name = uniqueRecord('Widget')
    await startWidget(page, form, name)
    await choose(page, textFile('needed.txt'))
    await create(page)
    await openWidget(page, name)
    await field(page).getByRole('button', { name: 'Remove needed.txt', exact: true }).click()
    await expect(page.getByTestId('toast-card')).toContainText('Attachment is required')
    await expectFiles(page, ['needed.txt'])
    await reopen(page, name)
    await expectFiles(page, ['needed.txt'])
})

test('a view that changes nothing shows the files and opens them', async ({ page }) => {
    await login(page)
    await openNewWidget(page)
    await choose(page, textFile('read.txt', 'the text of the file'))
    await expectFiles(page, ['read.txt'])
    await page.getByTestId('formsstub-widget-view').click()
    await expect(part(page, 'pick')).toHaveCount(0)
    await expect(field(page).getByRole('button', { name: 'Remove read.txt' })).toHaveCount(0)
    await open(page, 'read.txt').click()
    await expect(page.getByRole('dialog')).toContainText('the text of the file')
})

test('the upload goes on when the user leaves the record', async ({ page }) => {
    await login(page)
    const name = await openNewWidget(page)
    const restore = await slowUploads(page)
    await choose(page, BIG)
    await expect(progress(page)).toBeVisible()
    await page.getByTestId('formsstub-widget-new').click()
    await expect(page.getByTestId('formsstub-widget-create')).toBeVisible()
    await openWidget(page, name)
    // The upload is of the record, and not of the field on the screen
    await expect(progress(page)).toBeVisible()
    await restore()
    await expectFiles(page, ['big.bin'])
    await reopen(page, name)
    await expectFiles(page, ['big.bin'])
})

test.describe('on a phone', () => {
    test.use({ hasTouch: true })

    test('files are chosen and removed with a finger', async ({ page }) => {
        await login(page)
        const form = await buildForm(page)
        const name = uniqueRecord('Widget')
        await startWidget(page, form, name)
        await create(page)
        await page.setViewportSize(PHONE)
        await openWidget(page, name)
        await choose(page, textFile('finger.txt'))
        await expectFiles(page, ['finger.txt'])

        const remove = field(page).getByRole('button', { name: 'Remove finger.txt', exact: true })
        for (const target of [open(page, 'finger.txt'), remove, part(page, 'pick')])
            expect((await layoutSizeOf(target)).height).toBeGreaterThanOrEqual(44)
        await remove.click()
        await expectFiles(page, [])
        await expect(part(page, 'pick')).toBeFocused()
    })
})
