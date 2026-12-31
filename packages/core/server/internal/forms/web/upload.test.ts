import { newId } from '@ferrobase/client'
import { solveChallenge } from '@tinycld/core/client/internal/lib/web-forms/pow-solver'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import { type TestServer, untilPasses } from '@tinycld/core/server/internal/test-server'
import {
    FIELDS,
    type Form,
    type FormsServer,
    oldStamp,
    openUpload,
    publishForm,
    query,
    startFormsServer,
    type Upload,
    uploadFile,
    uploadStream,
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// The upload of a file by a visitor, over HTTP. Each limit is of one form, so each test publishes its own.
const MB = 1024 * 1024
const HOUR = 60 * 60 * 1000
const PDF = '%PDF-1.4\n%%EOF\n'
const HTML = '<!DOCTYPE html><html><body><script>alert(1)</script></body></html>'

let forms: FormsServer
let server: TestServer
let clients: ReturnType<typeof testClients>
let admin: Awaited<ReturnType<ReturnType<typeof testClients>['signIn']>>

beforeAll(async () => {
    forms = await startFormsServer()
    server = forms.server
    // At the start of a window of the limits, so that no test crosses into the next one
    const now = await server.clock.advance(0)
    await server.clock.advance(HOUR - (now % HOUR))
    clients = testClients(server)
    admin = await clients.signIn('admin')
})

afterAll(async () => {
    clients?.close()
    await forms?.stop()
})

const storedFiles = () => query(forms.directory, 'SELECT name, size, type FROM _files ORDER BY id')

async function opened(set = {}, fields = FIELDS) {
    const form = await publishForm(admin, set, fields)
    return { form, stamp: await oldStamp(server, form), client: newId() }
}

interface Opened {
    form: Form
    stamp: string
    client: string
}

const send = (
    { form, stamp, client }: Opened,
    key: string,
    body: BodyInit,
    rest: Partial<Upload> = {}
) => uploadFile(server, form, key, { body, stamp, client, ...rest })

/**
 * The answer to a file whose length is over the limit. The server refuses it by its length and closes the connection, so
 * the test sends no byte: a write at that time can fail before the client reads the answer.
 */
async function refusedByLength({ form, stamp, client }: Opened, size: number) {
    const headers = { 'Content-Length': String(size) }
    const sent = openUpload(server, form, 'docs', { stamp, client, name: 'big.bin', headers })
    const { status, body } = await sent.answer
    return { status, body }
}

async function answerOf(response: Response) {
    return { status: response.status, body: await response.json() }
}

const refused = (status: number, code: string) => ({ status, body: { error: { code } } })

describe('an upload', () => {
    test('stores the file and gives a ticket', async () => {
        const visit = await opened()
        const answer = await answerOf(await send(visit, 'cv', PDF, { name: 'résumé.pdf' }))
        expect(answer).toEqual({
            status: 200,
            body: {
                ticket: expect.any(String),
                name: 'résumé.pdf',
                size: PDF.length,
                type: 'application/pdf',
            },
        })
        expect(storedFiles()).toContainEqual({
            name: 'résumé.pdf',
            size: PDF.length,
            type: 'application/pdf',
        })
    })

    test('never stores the type that the sender says', async () => {
        const visit = await opened()
        const answer = await answerOf(await send(visit, 'docs', 'words', { type: 'image/png' }))
        expect(answer.body.type).toBe('application/octet-stream')
    })

    test('cleans the name of the file', async () => {
        const visit = await opened()
        const answer = await answerOf(await send(visit, 'docs', 'a', { name: '../a\nb.txt' }))
        expect(answer).toMatchObject({ status: 200, body: { name: 'ab.txt', size: 1 } })
    })

    test('of a file with no bytes is refused and deleted', async () => {
        const visit = await opened()
        const before = storedFiles()
        const answer = await answerOf(await send(visit, 'docs', ''))
        const text = 'This file is empty.'
        expect(answer).toMatchObject({
            status: 400,
            body: {
                error: { code: 'empty_file', message: text, errors: { 'answers.docs': text } },
            },
        })
        expect(storedFiles()).toEqual(before)
    })

    test('of a type that the field does not take is refused and deleted', async () => {
        const visit = await opened()
        const before = storedFiles()
        const sent = await send(visit, 'cv', HTML, { type: 'image/png', name: 'a.png' })
        const text = 'a.png is not an accepted type'
        expect(await answerOf(sent)).toEqual({
            status: 400,
            body: {
                error: { code: 'invalid_file', message: text, errors: { 'answers.cv': text } },
            },
        })
        expect(storedFiles()).toEqual(before)
    })

    test('has the limit of its field, 10 MB with none', async () => {
        const visit = await opened()
        const bytes = (size: number) => new Uint8Array(size)
        expect((await send(visit, 'docs', bytes(10 * MB))).status).toBe(200)
        const before = storedFiles()
        const text = 'big.bin is larger than 10 MB'
        expect(await refusedByLength(visit, 10 * MB + 1)).toEqual({
            status: 413,
            body: {
                error: { code: 'too_large', message: text, errors: { 'answers.docs': text } },
            },
        })
        expect(storedFiles()).toEqual(before)
    })

    test('is never larger than all files of a submission together', async () => {
        const visit = await opened({ max_upload_mb: 1 })
        expect((await send(visit, 'docs', new Uint8Array(MB))).status).toBe(200)
        expect(await refusedByLength(visit, MB + 1)).toMatchObject({
            status: 413,
            body: { error: { message: 'big.bin is larger than 1 MB' } },
        })
    })

    test('with no length is cut while it is read', async () => {
        const visit = await opened()
        const before = storedFiles()
        const sender = { stamp: visit.stamp, client: visit.client }
        const upload = (size: number, isWhole: boolean) =>
            uploadStream(server, visit.form, 'docs', sender, new Uint8Array(size), { isWhole })
        // One byte over the limit, and no end: the answer does not wait for the rest
        expect(await upload(10 * MB + 1, false)).toMatchObject({
            status: 413,
            body: { error: { code: 'too_large' } },
        })
        expect(storedFiles()).toEqual(before)
        expect((await upload(10 * MB, true)).status).toBe(200)
    })

    test('is for a file field of a live form, from its own page', async () => {
        const visit = await opened()
        const before = storedFiles()
        expect(await answerOf(await send(visit, 'name', PDF))).toEqual({
            status: 404,
            body: { error: { code: 'unknown_field', message: 'Not a file field' } },
        })
        // The page can have a field that the form lost
        for (const key of ['nope', '__proto__']) {
            expect(await answerOf(await send(visit, key, PDF)), key).toMatchObject({
                status: 409,
                body: { error: { code: 'form_changed' } },
            })
        }
        const off = await publishForm(admin, { enabled: false })
        expect((await send({ ...visit, form: off }, 'cv', PDF)).status).toBe(404)
        for (const Origin of ['https://evil.example', 'null']) {
            const sent = await send(visit, 'cv', PDF, { headers: { Origin } })
            expect(await answerOf(sent)).toMatchObject(refused(403, 'forbidden_origin'))
        }
        expect(storedFiles()).toEqual(before)
    })

    test('has a stamp that is old enough', async () => {
        const visit = await opened()
        const wrong = await send({ ...visit, stamp: 'x' }, 'cv', PDF)
        expect(await answerOf(wrong)).toMatchObject(refused(400, 'invalid_stamp'))
        const stamp = await forms.youngStamp(visit.form)
        const soon = await send({ ...visit, stamp }, 'cv', PDF)
        expect(await answerOf(soon)).toMatchObject(refused(400, 'too_fast'))
    })

    test('has headers that can be read', async () => {
        const visit = await opened()
        for (const client of ['', 'a:b', 'a'.repeat(65)]) {
            const sent = await send({ ...visit, client }, 'cv', PDF)
            expect(await answerOf(sent), client).toMatchObject(refused(400, 'unreadable_upload'))
        }
        const sent = await send(visit, 'cv', PDF, { headers: { 'X-File-Name': '%E0%A4%A' } })
        expect(await answerOf(sent)).toMatchObject(refused(400, 'unreadable_upload'))
        expect((await send({ ...visit, client: 'a'.repeat(64) }, 'cv', PDF)).status).toBe(200)
    })

    test('has a proof when the form asks for it, which it does not use up', async () => {
        const visit = await opened({ require_pow: true })
        for (const header of ['', 'no json', '{}', '{"number":1,"token":"x"}']) {
            const sent = await send(visit, 'cv', PDF, { headers: { 'X-Form-Proof': header } })
            expect(await answerOf(sent), header).toMatchObject(refused(400, 'invalid_proof'))
        }
        const challenge = await (await server.fetch(`${visit.form.path}/challenge`)).json()
        const headers = { 'X-Form-Proof': JSON.stringify(await solveChallenge(challenge)) }
        expect((await send(visit, 'cv', PDF, { headers })).status).toBe(200)
        expect((await send(visit, 'cv', PDF, { headers })).status).toBe(200)
    })

    test('of one form stops at 400 in one hour', async () => {
        const visit = await opened()
        expect((await send(visit, 'docs', 'a')).status).toBe(200)
        await forms.fill('uploads', visit.form, 398)
        // Upload 400 passes and upload 401 is refused
        expect((await send(visit, 'docs', 'a')).status).toBe(200)
        const over = await send(visit, 'docs', 'a')
        expect(over.status).toBe(429)
        expect(over.headers.get('retry-after')).toBe('3600')
    })

    test('of one form stops at 2,048 MB in one hour', async () => {
        const large = FIELDS.map(f => (f.key === 'docs' ? { ...f, maxSizeMb: 100 } : f))
        const visit = await opened({ max_upload_mb: 100 }, large)
        await forms.fill('bytes', visit.form, 1948 * MB)
        // With no length, the limit of the field counts, so this one byte takes the last 100 MB
        const last = await uploadStream(
            server,
            visit.form,
            'docs',
            { stamp: visit.stamp, client: visit.client },
            new Uint8Array(1),
            { isWhole: true }
        )
        expect(last.status).toBe(200)
        expect((await send(visit, 'docs', 'a')).status).toBe(429)
    })

    test('counts its Content-Length, and a refusal of the bytes uses no upload', async () => {
        const visit = await opened()
        await forms.fill('uploads', visit.form, 399)
        // Bytes count in units of 4 KiB, each started one as a whole: one unit is left
        await forms.fill('bytes', visit.form, 2048 * MB - 4096)
        expect((await send(visit, 'docs', new Uint8Array(4097))).status).toBe(429)
        // 50 bytes fit, though the limit of the field does not, and upload 400 is still free
        expect((await send(visit, 'docs', new Uint8Array(50))).status).toBe(200)
        expect(await forms.fits('uploads', visit.form, 1)).toBe(false)
    })

    test('with a length over the limit is refused before one byte of it', async () => {
        const visit = await opened()
        const headers = { 'Content-Length': String(20 * MB) }
        const sender = { stamp: visit.stamp, client: visit.client, headers }
        const open = openUpload(server, visit.form, 'docs', sender)
        expect(await open.answer).toMatchObject({
            status: 413,
            body: { error: { code: 'too_large' } },
        })
    })

    test('that no submit takes is deleted by the server', async () => {
        const visit = await opened()
        expect((await send(visit, 'cv', PDF, { name: 'unsent.pdf' })).status).toBe(200)
        const unsent = () => storedFiles().filter(file => file.name === 'unsent.pdf')
        expect(unsent()).toHaveLength(1)
        await server.clock.advance(25 * HOUR)
        // The advance starts the hourly delete of the server, and does not wait for its end
        await untilPasses(() => expect(unsent()).toEqual([]))
    })
})
