import { connect, newId } from '@ferrobase/client'
import { type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { syncUrl } from '@tinycld/core/server/internal/test-server'
import {
    FIELDS,
    type Form,
    oldStamp,
    publishForm,
    startFormsServer,
    submitForm,
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { SubmissionsPage } from './submissions-page'

let forms: Awaited<ReturnType<typeof startFormsServer>>
let clients: ReturnType<typeof testClients>
let admin: SignedInClient
let form: Form

const TEXT_KEYS = ['name', 'note']

beforeAll(async () => {
    forms = await startFormsServer()
    clients = testClients(forms.server)
    admin = await clients.signIn('admin')
    form = await publishForm(admin, {}, FIELDS)
    const created = await forms.server.clock.advance(0)
    // The answers of the probe are `{ name: 'Ada' }`. Three of one time, so that the id decides their order
    await forms.submissions(form, { client: 'same', count: 3, created })
    await forms.submissions(form, { client: 'old', count: 1, created: created - 1_000 })
})

afterAll(async () => {
    clients?.close()
    await forms?.stop()
})

const read = async ({ connection }: SignedInClient, args: object = {}) =>
    (await connection.call('core.formSubmissions', {
        form: form.id,
        textKeys: TEXT_KEYS,
        limit: 2,
        ...args,
    })) as SubmissionsPage

test('an owner and an admin get the pages, the newest first, each row one time', async () => {
    const owner = await clients.signIn('owner')

    for (const user of [owner, admin]) {
        const first = await read(user)
        const second = await read(user, { after: first.next })
        const all = [...first.submissions, ...second.submissions]

        expect(all.map(row => row.texts)).toEqual(
            Array.from({ length: 4 }, () => ({ name: 'Ada' }))
        )
        expect(new Set(all.map(row => row.id)).size).toBe(4)
        expect(all.map(row => row.created)).toEqual(
            all.map(row => row.created).sort((a, b) => b - a)
        )
        expect(second.next).toBeNull()
    }
})

test('a text is cut, and only the texts of the asked keys come', async () => {
    const note = { ...FIELDS[0], key: 'note', label: 'Note', required: false }
    const other = await publishForm(admin, {}, [...FIELDS, note])
    const long = 'x'.repeat(5_000)
    const answers = { name: long, note: 'kept out', age: 4 }
    const stamp = await oldStamp(forms.server, other)
    const body = { answers, files: {}, clientId: newId(), stamp, website: '' }
    const sent = await submitForm(forms.server, other, body)
    expect(sent.status, await sent.text()).toBe(200)

    const page = await read(admin, { form: other.id, textKeys: ['name', 'age'] })

    expect(page.submissions.map(row => row.texts)).toEqual([{ name: 'x'.repeat(200) }])
    const none = await read(admin, { form: other.id, textKeys: [] })
    expect(none.submissions.map(row => row.texts)).toEqual([{}])
})

test.each(['member', 'guest'] as const)('a %s is refused', async role => {
    const user = await clients.signIn(role)

    await expect(read(user)).rejects.toMatchObject({ code: 'rejected', reason: 'not_allowed' })
})

test('a visitor, who has no session, gets nothing', async () => {
    const connection = connect({ url: syncUrl(forms.server), auth: () => null })
    try {
        await expect(
            connection.call('core.formSubmissions', { form: form.id, textKeys: [], limit: 2 })
        ).rejects.toBeTruthy()
    } finally {
        connection.close()
    }
})
