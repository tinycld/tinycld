import { newId, type Row } from '@ferrobase/client'
import { solveChallenge } from '@tinycld/core/client/internal/lib/web-forms/pow-solver'
import { remove, testClients } from '@tinycld/core/server/internal/schema-client'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import {
    FIELDS,
    type Form,
    type FormsServer,
    oldStamp,
    publishForm,
    query,
    startFormsServer,
    submitForm,
    uploadFile,
} from '@tinycld/core/server/internal/test-web-forms'
import type { PowProof } from '@tinycld/core/shared/internal/lib/web-forms/proof'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// The submit of a web form, over HTTP.
const HOUR = 60 * 60 * 1000
const PDF = '%PDF-1.4\n%%EOF\n'
const CHOOSE = 'Choose the file again.'

let forms: FormsServer
let server: TestServer
let clients: ReturnType<typeof testClients>
let admin: Awaited<ReturnType<ReturnType<typeof testClients>['signIn']>>

async function start(env?: Record<string, string>) {
    forms = await startFormsServer(env)
    server = forms.server
    // At the start of a window of the limits, so that no test crosses into the next one
    const now = await server.clock.advance(0)
    await server.clock.advance(HOUR - (now % HOUR))
    clients = testClients(server)
    admin = await clients.signIn('admin')
}

beforeAll(() => start())

afterAll(async () => {
    clients?.close()
    await forms?.stop()
})

interface Visit {
    form: Form
    stamp: string
}

async function opened(set: Row = {}, fields: Row[] = FIELDS, rules?: Row[]): Promise<Visit> {
    const form = await publishForm(admin, set, fields, rules)
    return { form, stamp: await oldStamp(server, form) }
}

interface Body {
    answers: Record<string, unknown>
    files: Record<string, string[]>
    clientId: string
    stamp: string
    website: string
    proof?: PowProof
}

/** The body of a new load of the page. */
const fresh = ({ stamp }: Visit, rest: Partial<Body> = {}): Body => ({
    answers: { name: 'Ada' },
    files: {},
    clientId: newId(),
    stamp,
    website: '',
    ...rest,
})

const proofOf = async ({ form }: Visit) =>
    solveChallenge(await (await server.fetch(`${form.path}/challenge`)).json())

const submit = (visit: Visit, body: unknown, headers?: Record<string, string>) =>
    submitForm(server, visit.form, body, headers)

async function ticketOf(visit: Visit, body: Body, key: string, name = 'a.pdf', content = PDF) {
    const sent = await uploadFile(server, visit.form, key, {
        body: content,
        name,
        stamp: visit.stamp,
        client: body.clientId,
        headers: body.proof ? { 'X-Form-Proof': JSON.stringify(body.proof) } : {},
    })
    expect(sent.status, await sent.clone().text()).toBe(200)
    return String((await sent.json()).ticket)
}

async function answerOf(response: Response) {
    return { status: response.status, body: await response.json() }
}

const OK = { status: 200, body: { ok: true } }
const refused = (status: number, code: string) => ({ status, body: { error: { code } } })

async function errorsOf(response: Response) {
    const { status, body } = await answerOf(response)
    expect(status).toBe(400)
    return body.error.errors
}

function stored(visit: Visit) {
    const rows = query(
        forms.directory,
        'SELECT * FROM core_form_submissions WHERE publication = ? ORDER BY id',
        visit.form.publication
    )
    return rows.map(row => ({ ...row, answers: JSON.parse(String(row.answers)) }) as Row)
}

const storedFiles = (submission: unknown) =>
    query(
        forms.directory,
        'SELECT id, field, file, name, size FROM core_form_submission_files WHERE submission = ? ORDER BY name',
        String(submission)
    )

describe('a submit', () => {
    test('stores the answers and the files', async () => {
        const visit = await opened()
        const body = fresh(visit)
        body.files = {
            cv: [await ticketOf(visit, body, 'cv', 'cv.pdf')],
            docs: [
                await ticketOf(visit, body, 'docs', 'b.txt', 'b'),
                await ticketOf(visit, body, 'docs', 'c.txt', 'cc'),
            ],
            photo: [],
        }
        const sent = await submit(visit, body, { 'User-Agent': 'a'.repeat(400) })
        expect(await answerOf(sent)).toEqual(OK)
        const [row, ...others] = stored(visit)
        expect(others).toEqual([])
        expect(row).toMatchObject({
            form: visit.form.id,
            client_id: body.clientId,
            user_agent: 'a'.repeat(300),
            created: expect.any(Number),
        })
        const files = storedFiles(row.id)
        expect(files).toEqual(
            [
                { id: files[0].file, file: files[0].file, field: 'docs', name: 'b.txt', size: 1 },
                { id: files[1].file, file: files[1].file, field: 'docs', name: 'c.txt', size: 2 },
                { id: files[2].file, file: files[2].file, field: 'cv', name: 'cv.pdf', size: 15 },
            ].sort((a, b) => String(a.name).localeCompare(String(b.name)))
        )
        // A single file field holds one row id, and a field with many files a list
        expect(row.answers).toEqual({
            name: 'Ada',
            cv: files[2].id,
            docs: [files[0].id, files[1].id],
        })
    })

    test('stores only the answers of the fields of the form', async () => {
        const visit = await opened()
        // An answer of a key that the form does not have, with no value, is dropped. A file comes only with a ticket
        const empty = { gone: null, note: '', tags: [], agreed: false }
        const answers = { name: 'A', cv: 'someFileId', ...empty }
        const body = fresh(visit, { answers, files: { other: [] } })
        expect((await submit(visit, body)).status).toBe(200)
        expect(stored(visit)[0].answers).toEqual({ name: 'A' })
    })

    test.each([
        ['an answer', { answers: { name: 'A', gone: 'x' } }],
        ['a number', { answers: { name: 'A', gone: 0 } }],
        ['the name of a member of each object', { answers: { name: 'A', constructor: 2 } }],
        ['a file', { files: { gone: ['a ticket'] } }],
    ])('with %s of a field that the form does not have is refused', async (_case, sent) => {
        const visit = await opened()
        const response = await submit(visit, fresh(visit, sent))
        expect(await answerOf(response)).toEqual({
            status: 409,
            body: {
                error: {
                    code: 'form_changed',
                    message:
                        'This form changed while you filled it in. Check your answers and send it again.',
                },
            },
        })
        expect(stored(visit)).toEqual([])
    })

    test('with a number that is not finite is refused', async () => {
        const visit = await opened()
        const body = JSON.stringify(fresh(visit, { answers: { name: 'A', age: 0 } }))
        // No program makes this text with `JSON.stringify`
        const sent = await submit(visit, body.replace('"age":0', '"age":1e999'))
        expect(await errorsOf(sent)).toEqual({ 'answers.age': 'Age must be a number' })
    })

    test('keeps what is sent for a field that is hidden, and requires none', async () => {
        const hidden = { page: 'main', width: 'full', required: true, hidden: true }
        const unseen = [
            ...FIELDS,
            { ...hidden, key: 'code', label: 'Code', kind: 'text' },
            { ...hidden, hidden: false, key: 'why', label: 'Why', kind: 'text' },
        ]
        const rules = [
            {
                key: 'short',
                when: [{ field: 'age', op: 'eq', value: 1 }],
                actions: [{ action: 'hide', field: 'why' }],
            },
        ]
        const visit = await opened({}, unseen, rules)
        // With the rule off, `why` is required, and the hidden `code` is not
        const shown = await submit(visit, fresh(visit, { answers: { name: 'A', age: 2 } }))
        expect(await errorsOf(shown)).toEqual({ 'answers.why': 'Why is required' })
        const none = fresh(visit, { answers: { name: 'A', age: 1 } })
        expect((await submit(visit, none)).status).toBe(200)
        const sent = { name: 'B', age: 1, code: 'c', why: 'w' }
        expect((await submit(visit, fresh(visit, { answers: sent }))).status).toBe(200)
        const answers = stored(visit).map(row => row.answers)
        expect(answers).toContainEqual({ name: 'A', age: 1 })
        // The page does not show them, and the server does not drop them
        expect(answers).toContainEqual(sent)
    })

    test('computes a computed value itself', async () => {
        const double = {
            key: 'double',
            label: 'Double',
            page: 'main',
            kind: 'computed',
            decimals: 0,
            expression: { mul: [{ var: 'age' }, 2] },
        }
        const visit = await opened({}, [...FIELDS, double])
        const answers = { name: 'A', age: 4, double: 999 }
        expect((await submit(visit, fresh(visit, { answers }))).status).toBe(200)
        expect(stored(visit)[0].answers).toEqual({ name: 'A', age: 4, double: 8 })
    })

    test('a required file field is filled by its ticket', async () => {
        const required = FIELDS.map(f => (f.key === 'cv' ? { ...f, required: true } : f))
        const visit = await opened({}, required)
        const body = fresh(visit)
        expect(await errorsOf(await submit(visit, body))).toEqual({
            'answers.cv': 'CV is required',
        })
        body.files = { cv: [await ticketOf(visit, body, 'cv')] }
        expect((await submit(visit, body)).status).toBe(200)
    })

    test('gives all errors at once, and the proof stays usable', async () => {
        const visit = await opened({ require_pow: true })
        const proof = await proofOf(visit)
        const bad = await submit(visit, fresh(visit, { answers: { age: 'x' }, proof }))
        expect(await errorsOf(bad)).toEqual({
            'answers.name': 'Name is required',
            'answers.age': 'Age must be a number',
        })
        expect(await answerOf(await submit(visit, fresh(visit, { proof })))).toEqual(OK)
        const again = await submit(visit, fresh(visit, { proof }))
        expect(await answerOf(again)).toEqual({
            status: 400,
            body: { error: { code: 'invalid_proof', message: 'Please wait and try again' } },
        })
        for (const wrong of [undefined, { number: proof.number, token: 'x' }]) {
            const sent = await submit(visit, fresh(visit, { proof: wrong }))
            expect(await answerOf(sent)).toMatchObject(refused(400, 'invalid_proof'))
        }
        expect(stored(visit)).toHaveLength(1)
    })

    test('takes only the ticket of this visitor, form and field', async () => {
        const visit = await opened()
        const other = await opened()
        const body = fresh(visit)
        const ofOtherClient = await ticketOf(visit, fresh(visit), 'cv')
        const ofOtherForm = await ticketOf(other, body, 'cv')
        const ofOtherField = await ticketOf(visit, body, 'photo')
        for (const ticket of [ofOtherClient, ofOtherForm, ofOtherField, 'x', '', visit.stamp]) {
            const sent = await submit(visit, { ...body, files: { cv: [ticket] } })
            expect(await errorsOf(sent), ticket).toEqual({ 'answers.cv': CHOOSE })
        }
        const good = await ticketOf(visit, body, 'docs')
        const twice = await submit(visit, { ...body, files: { docs: [good, good] } })
        expect(await errorsOf(twice)).toEqual({ 'answers.docs': CHOOSE })
        const two = [await ticketOf(visit, body, 'cv'), await ticketOf(visit, body, 'cv')]
        const single = await submit(visit, { ...body, files: { cv: two } })
        expect(await errorsOf(single)).toEqual({ 'answers.cv': 'CV takes one file' })
        const none = await submit(visit, { ...body, files: { name: [good] } })
        expect(await errorsOf(none)).toEqual({ 'answers.name': 'Not a file field' })
        expect(stored(visit)).toEqual([])
    })

    test('takes a ticket one time, also after its submission is deleted', async () => {
        const visit = await opened()
        const body = fresh(visit)
        const used = await ticketOf(visit, body, 'cv')
        body.files = { cv: [used] }
        expect((await submit(visit, body)).status).toBe(200)
        // A ticket of another load of the page
        const next = fresh(visit, { files: { cv: [used] } })
        expect(await errorsOf(await submit(visit, next))).toEqual({ 'answers.cv': CHOOSE })
        await remove(admin, 'core/form_submissions', String(stored(visit)[0].id))
        expect(await errorsOf(await submit(visit, body))).toEqual({ 'answers.cv': CHOOSE })
        expect(stored(visit)).toEqual([])
    })

    test('takes no ticket after 2 hours', async () => {
        const visit = await opened()
        const body = fresh(visit)
        body.files = { cv: [await ticketOf(visit, body, 'cv')] }
        await server.clock.advance(2 * HOUR)
        const stamp = await oldStamp(server, visit.form)
        expect(await errorsOf(await submit(visit, { ...body, stamp }))).toEqual({
            'answers.cv': CHOOSE,
        })
        clients.close()
        clients = testClients(server)
        admin = await clients.signIn('admin')
    })

    test('takes 100 files of all fields, and refuses 101 before it reads one', async () => {
        const visit = await opened()
        const body = fresh(visit)
        const docs = await forms.tickets(visit.form, body.clientId, 'docs', 99)
        const photo = [await ticketOf(visit, body, 'photo', 'p.txt', 'a')]
        // Texts that are no tickets: the count refuses before any is read
        const over = await submit(visit, {
            ...body,
            files: { photo, docs: [...docs, 'x'] },
        })
        expect(await errorsOf(over)).toEqual({ 'answers.docs': 'Docs takes at most 100 files' })
        expect(await answerOf(await submit(visit, { ...body, files: { photo, docs } }))).toEqual(OK)
        expect(storedFiles(stored(visit)[0].id)).toHaveLength(100)
    })

    test('takes SVG for images, and no browser shows the stored file as a page of this server', async () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
        const cases = [
            { content: svg, type: 'application/octet-stream' },
            { content: `<?xml version="1.0"?>${svg}`, type: 'text/xml' },
        ]
        for (const { content, type } of cases) {
            const visit = await opened()
            const body = fresh(visit)
            const send = (text: string) =>
                uploadFile(server, visit.form, 'cv', {
                    body: text,
                    name: 'a.svg',
                    type: 'image/svg+xml',
                    stamp: visit.stamp,
                    client: body.clientId,
                })
            expect((await send(`<!DOCTYPE html><html>${svg}</html>`)).status).toBe(400)
            const sent = await send(content)
            expect(sent.status).toBe(200)
            const answer = await sent.json()
            expect(answer.type).toBe(type)
            body.files = { cv: [answer.ticket] }
            expect((await submit(visit, body)).status).toBe(200)
            const [file] = storedFiles(stored(visit)[0].id)
            const download = await admin.fetch(`/api/files/${file.file}`)
            expect(download.headers.get('content-type')).toContain(type)
            expect(download.headers.get('content-security-policy')).toContain('sandbox')
            expect(download.headers.get('x-content-type-options')).toBe('nosniff')
        }
    })

    test('has a limit for all files together', async () => {
        const visit = await opened({ max_upload_mb: 1 })
        const half = 'a'.repeat(512 * 1024)
        const body = fresh(visit)
        const docs = [
            await ticketOf(visit, body, 'docs', 'a.txt', half),
            await ticketOf(visit, body, 'docs', 'b.txt', half),
        ]
        const more = await ticketOf(visit, body, 'photo', 'c.txt', 'c')
        const over = await submit(visit, { ...body, files: { docs, photo: [more] } })
        const text = 'The files together are larger than 1 MB'
        expect(await errorsOf(over)).toEqual({ 'answers.docs': text, 'answers.photo': text })
        expect((await submit(visit, { ...body, files: { docs } })).status).toBe(200)
    })

    test('that was stored already is ok, before each limit and proof', async () => {
        const visit = await opened({ require_pow: true })
        const body = fresh(visit, { proof: await proofOf(visit) })
        expect((await submit(visit, body)).status).toBe(200)
        expect((await submit(visit, body)).status).toBe(200)
        // One of 200 is counted. The repeat was not: 198 more, then a submit with an error, which does not count
        await forms.fill('submits', visit.form, 198)
        expect((await submit(visit, fresh(visit, { answers: {} }))).status).toBe(400)
        // Request 200 passes and request 201 is refused
        const last = fresh(visit, { proof: await proofOf(visit) })
        expect((await submit(visit, last)).status).toBe(200)
        const over = await submit(visit, fresh(visit, { proof: await proofOf(visit) }))
        expect(over.status).toBe(429)
        expect(over.headers.get('retry-after')).toBe('3600')
        expect(await answerOf(await submit(visit, body))).toEqual(OK)
        expect(stored(visit)).toHaveLength(2)
    })

    test('that fails in its transaction keeps no row, and frees the proof and the tickets', async () => {
        const visit = await opened({ require_pow: true })
        const body = fresh(visit, { proof: await proofOf(visit) })
        const good = await ticketOf(visit, body, 'docs', 'good.pdf')
        const bad = await ticketOf(visit, body, 'docs', 'fail.pdf')
        const failed = await submit(visit, { ...body, files: { docs: [good, bad] } })
        expect(await answerOf(failed)).toMatchObject({
            status: 400,
            body: { error: { message: 'The probe refuses this file.' } },
        })
        expect(stored(visit)).toEqual([])
        expect(
            query(
                forms.directory,
                "SELECT id FROM core_form_submission_files WHERE name = 'good.pdf'"
            )
        ).toEqual([])
        expect(await answerOf(await submit(visit, { ...body, files: { docs: [good] } }))).toEqual(
            OK
        )
    })

    test('of the trap says ok and stores nothing', async () => {
        const visit = await opened()
        const real = await submit(visit, fresh(visit))
        const trap = await submit(visit, fresh(visit, { website: 'x', stamp: 'x' }))
        expect(await answerOf(trap)).toEqual(OK)
        for (const header of ['content-type', 'cache-control', 'content-length']) {
            expect(trap.headers.get(header), header).toBe(real.headers.get(header))
        }
        expect(stored(visit)).toHaveLength(1)
    })

    test('is from the page of the form, and for a live form', async () => {
        const visit = await opened()
        for (const Origin of ['https://evil.example', 'null', '']) {
            const sent = await submit(visit, fresh(visit), { Origin })
            expect(await answerOf(sent)).toMatchObject(refused(403, 'forbidden_origin'))
        }
        const off = await publishForm(admin, { enabled: false })
        expect((await submit({ ...visit, form: off }, fresh(visit))).status).toBe(404)
        expect(stored(visit)).toEqual([])
    })

    test('has a stamp that is old enough', async () => {
        const visit = await opened()
        const wrong = await submit(visit, fresh(visit, { stamp: 'x' }))
        expect(await answerOf(wrong)).toMatchObject(refused(400, 'invalid_stamp'))
        const stamp = await forms.youngStamp(visit.form)
        const soon = await submit(visit, fresh(visit, { stamp }))
        expect(await answerOf(soon)).toMatchObject(refused(400, 'too_fast'))
        expect(stored(visit)).toEqual([])
    })

    test('has a body that can be read', async () => {
        const visit = await opened()
        const good = fresh(visit)
        const wrong = [
            'no json',
            '[]',
            'null',
            { ...good, answers: [] },
            { ...good, files: { cv: 'x' } },
            { ...good, website: undefined },
            { ...good, clientId: 'a:b' },
            { ...good, clientId: '' },
            { ...good, clientId: 'a'.repeat(65) },
        ]
        for (const body of wrong) {
            expect(await answerOf(await submit(visit, body))).toMatchObject(
                refused(400, 'unreadable_submission')
            )
        }
        expect((await submit(visit, { ...good, clientId: 'a'.repeat(64) })).status).toBe(200)
    })

    // JSON can hold half a surrogate pair, and the database cannot
    test('with half a character in a text cannot be read', async () => {
        const visit = await opened()
        const marked = JSON.stringify(fresh(visit, { answers: { name: 'HALF' } }))
        const bodies = [
            marked.replace('HALF', 'a\\ud800b'),
            marked.replace('HALF', 'a\\udc00'),
            marked.replace('"HALF"', '[{"\\ud83d":1}]'),
        ]
        for (const body of bodies) {
            expect(await answerOf(await submit(visit, body))).toMatchObject(
                refused(400, 'unreadable_submission')
            )
        }
        expect(stored(visit)).toEqual([])
        const whole = marked.replace('HALF', '\\ud83d\\ude00')
        expect(await answerOf(await submit(visit, whole))).toEqual(OK)
    })

    test('with values that are nested too deep, or too many, cannot be read', async () => {
        const visit = await opened()
        const marked = JSON.stringify(fresh(visit, { answers: { name: 'DEEP' } }))
        const nested = (depth: number) => '['.repeat(depth) + ']'.repeat(depth)
        const bodies = [
            marked.replace('"DEEP"', nested(200_000)),
            marked.replace('"DEEP"', nested(20)),
            JSON.stringify(fresh(visit)).replace('{', `{"x":${nested(200_000)},`),
            // Some 990 KB of empty lists, and of numbers
            marked.replace('"DEEP"', `[${'[],'.repeat(330_000)}1]`),
            marked.replace('"DEEP"', `[${'1,'.repeat(490_000)}1]`),
        ]
        for (const body of bodies) {
            expect(await answerOf(await submit(visit, body))).toMatchObject(
                refused(400, 'unreadable_submission')
            )
        }
        expect(stored(visit)).toEqual([])
    })

    test('has a limit for the answers', async () => {
        // A text has at most 10,000 characters, so only many of them make answers this large
        const note = {
            page: 'main',
            width: 'full',
            required: false,
            hidden: false,
            kind: 'textarea',
        }
        const keys = Array.from({ length: 111 }, (_, i) => `note${i}`)
        const visit = await opened({}, [
            ...FIELDS,
            ...keys.map(key => ({ ...note, key, label: key })),
        ])
        const answers = (bytes: number) => {
            const empty = Object.fromEntries(keys.map(key => [key, '']))
            let left = bytes - JSON.stringify({ name: 'Ada', ...empty }).length
            const filled = keys.map(key => {
                const text = 'a'.repeat(Math.max(0, Math.min(10_000, left)))
                left -= text.length
                return [key, text]
            })
            return { name: 'Ada', ...Object.fromEntries(filled) }
        }
        const over = await submit(visit, fresh(visit, { answers: answers(900_001) }))
        expect(await errorsOf(over)).toEqual({ answers: 'The answers are too long' })
        const edge = await submit(visit, fresh(visit, { answers: answers(900_000) }))
        expect(await answerOf(edge)).toEqual(OK)
        const huge = await submit(visit, fresh(visit, { answers: answers(1_100_000) }))
        expect(huge.status).toBe(413)
    })
})

// A server of its own, after the tests above: its transactions last longer than the 1 s of a server, so that a test can
// hold the writer while two submits start
describe('two submits at the same time', () => {
    beforeAll(async () => {
        clients.close()
        await forms.stop()
        await start({ FERROBASE_SERVER_CODE_TRANSACTION_LIMIT_MS: '10000' })
    })

    /**
     * Sends two submits that both pass the first look-up before either stores. The writer is held, so neither can store.
     * The count of the limit, after that look-up, needs the writer too: it cannot be read while the writer is held, so
     * no hold can wait for it. It says after the round whether both passed the look-up. A submit that came too late for
     * the hold finds the other one stored and counts nothing: that round shows nothing, and a longer hold follows.
     */
    async function together(bodiesOf: (visit: Visit) => Promise<Body[]>) {
        for (const ms of [2_000, 3_000, 4_000]) {
            const visit = await opened({ require_pow: true })
            const bodies = await bodiesOf(visit)
            const hold = forms.hold(ms)
            await new Promise(resolve => setTimeout(resolve, 200))
            const address = '203.0.113.9'
            const from = { 'X-Forwarded-For': address }
            const sent = await Promise.all(bodies.map(body => submit(visit, body, from)))
            await hold
            // Each request that passed the look-up counted one try of its network
            const { publication } = visit.form
            const network = { ...visit.form, publication: `${publication} ${address}/32` }
            if (!(await forms.fits('network-tries', network, 29))) {
                return { statuses: sent.map(r => r.status).sort(), rows: stored(visit).length }
            }
        }
        throw new Error('the two submits never passed the first look-up together')
    }

    test('store one', async () => {
        const found = await together(async visit => {
            const body = fresh(visit, { proof: await proofOf(visit) })
            return [body, body]
        })
        expect(found).toEqual({ statuses: [200, 200], rows: 1 })
    })

    test('with one proof store one', async () => {
        const found = await together(async visit => {
            const proof = await proofOf(visit)
            return [fresh(visit, { proof }), fresh(visit, { proof })]
        })
        expect(found).toEqual({ statuses: [200, 400], rows: 1 })
    })
})
