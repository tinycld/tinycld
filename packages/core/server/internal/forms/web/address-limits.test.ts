import { newId } from '@ferrobase/client'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import {
    type Form,
    type FormsServer,
    oldStamp,
    publishForm,
    query,
    startFormsServer,
    submitForm,
    uploadFile,
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// The limits of one network on one form. A trusted proxy gives the address of each visitor.
const MB = 1024 * 1024
const UNIT = 4 * 1024
const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const ONE = '203.0.113.1'
const OTHER = '203.0.113.2'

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

const from = (address: string) => ({ 'X-Forwarded-For': address })

async function opened() {
    const form = await publishForm(admin)
    return { form, stamp: await oldStamp(server, form) }
}

type Visit = Awaited<ReturnType<typeof opened>>

const bodyOf = ({ stamp }: Visit, clientId = newId()) => ({
    answers: { name: 'Ada' },
    files: {},
    clientId,
    stamp,
    website: '',
})

const submit = (visit: Visit, address: string, body = bodyOf(visit)) =>
    submitForm(server, visit.form, body, from(address))

async function statuses(visit: Visit, address: string, count: number) {
    const all: number[] = []
    for (let i = 0; i < count; i++) all.push((await submit(visit, address)).status)
    return all
}

const upload = (visit: Visit, address: string, bytes = 1) =>
    uploadFile(server, visit.form, 'docs', {
        body: new Uint8Array(bytes),
        name: 'a.txt',
        stamp: visit.stamp,
        client: newId(),
        headers: from(address),
    })

/** The counts of a network on a form, as `fill` takes them in the place of a form. */
const networkOf = ({ publication, ...form }: Form, address: string): Form => ({
    ...form,
    publication: `${publication} ${address}/32`,
})

async function refusalOf(response: Response) {
    const { error } = await response.json()
    return {
        status: response.status,
        retryAfter: response.headers.get('Retry-After'),
        code: error.code,
        message: error.message,
    }
}

describe('the limits of one network on one form', () => {
    test('take 5 submits in 10 minutes, and another network still sends', async () => {
        const visit = await opened()
        const first = bodyOf(visit)
        expect((await submit(visit, ONE, first)).status).toBe(200)
        expect(await statuses(visit, ONE, 4)).toEqual([200, 200, 200, 200])
        expect(await refusalOf(await submit(visit, ONE))).toEqual({
            status: 429,
            retryAfter: '600',
            code: 'too_many_requests',
            message: 'Too many submissions from your network. Try again in 10 minutes.',
        })
        expect(await statuses(visit, OTHER, 1)).toEqual([200])
        // A send again of a submission that is stored: its answer was lost
        expect((await submit(visit, ONE, first)).status).toBe(200)
        // Another form of the same visitor has a count of its own
        expect(await statuses(await opened(), ONE, 1)).toEqual([200])

        await server.clock.advance(10 * MINUTE)
        expect(await statuses(visit, ONE, 1)).toEqual([200])
    })

    test('a refused network takes nothing of the limit of the form', async () => {
        const visit = await opened()
        expect(await statuses(visit, ONE, 8)).toEqual([200, 200, 200, 200, 200, 429, 429, 429])
        // 200 an hour, and 5 are used
        await forms.fill('submits', visit.form, 195)
        expect(await forms.fits('submits', visit.form, 1)).toBe(false)
    })

    test('count only the stored submissions in the 5', async () => {
        const visit = await opened()
        const invalid = () => submit(visit, ONE, { ...bodyOf(visit), answers: { name: '' } })
        for (let i = 0; i < 6; i++) expect((await invalid()).status).toBe(400)
        expect(await statuses(visit, ONE, 6)).toEqual([200, 200, 200, 200, 200, 429])
        // The refused ones are not of the 200 of the form either
        await forms.fill('submits', visit.form, 195)
        expect(await forms.fits('submits', visit.form, 1)).toBe(false)
    })

    test('take 30 tries in 10 minutes, stored or refused', async () => {
        const visit = await opened()
        const invalid = () => submit(visit, ONE, { ...bodyOf(visit), answers: { name: '' } })
        for (let i = 0; i < 30; i++) expect((await invalid()).status).toBe(400)
        expect((await invalid()).status).toBe(429)
        expect(await statuses(visit, ONE, 1)).toEqual([429])
        expect(await statuses(visit, OTHER, 1)).toEqual([200])
    })

    // Also each one that no other limit counts, such as one with a wrong stamp: each costs the read of its body
    test('read 120 bodies in 10 minutes, and another network still sends', async () => {
        const visit = await opened()
        const wrong = () => submit(visit, ONE, { ...bodyOf(visit), stamp: 'no stamp' })
        for (let i = 0; i < 120; i++) expect((await wrong()).status).toBe(400)
        expect(await refusalOf(await wrong())).toEqual({
            status: 429,
            retryAfter: '600',
            code: 'too_many_requests',
            message: 'Too many submissions from your network. Try again in 10 minutes.',
        })
        expect(await statuses(visit, OTHER, 1)).toEqual([200])
        await server.clock.advance(10 * MINUTE)
        expect(await statuses(visit, ONE, 1)).toEqual([200])
    })

    test('a form takes 1,000 tries in an hour, of all networks together', async () => {
        const visit = await opened()
        const invalid = (address: string) =>
            submit(visit, address, { ...bodyOf(visit), answers: { name: '' } })
        await forms.fill('tries', visit.form, 999)
        expect((await invalid(ONE)).status).toBe(400)
        expect(await refusalOf(await invalid(OTHER))).toEqual({
            status: 429,
            retryAfter: '3600',
            code: 'too_many_requests',
            message: 'This form has received too many submissions. Try again in an hour.',
        })
    })

    test('store no more than 5 of the submissions that come at one time', async () => {
        const visit = await opened()
        const answers = await Promise.all(Array.from({ length: 12 }, () => submit(visit, ONE)))
        const all = answers.map(answer => answer.status).sort()
        expect(all).toEqual([200, 200, 200, 200, 200, 429, 429, 429, 429, 429, 429, 429])
    })

    test('keep no address: no column and no log has it', async () => {
        const visit = await opened()
        await statuses(visit, '198.51.100.77', 6)
        const rows = query(
            forms.directory,
            'SELECT * FROM core_form_submissions WHERE publication = ?',
            visit.form.publication
        )
        expect(rows).toHaveLength(5)
        expect(rows.map(row => row.ip_hash || null)).toEqual([null, null, null, null, null])
        expect(JSON.stringify(rows)).not.toContain('198.51.100')
        expect(forms.linesOf('198.51.100')).toEqual([])
    })

    test('take 200 files in an hour', async () => {
        const visit = await opened()
        await forms.fill('network-uploads', networkOf(visit.form, ONE), 199)
        expect((await upload(visit, ONE)).status).toBe(200)
        expect(await refusalOf(await upload(visit, ONE))).toEqual({
            status: 429,
            retryAfter: '3600',
            code: 'too_many_requests',
            message: 'Too many files from your network. Try again in an hour.',
        })
        expect((await upload(visit, OTHER)).status).toBe(200)
        // 400 an hour for the form, and the refused upload is not one of the 2 that are used
        await forms.fill('uploads', visit.form, 398)
        expect(await forms.fits('uploads', visit.form, 1)).toBe(false)
    })

    // The bytes are checked first: a refusal of the bytes uses up no upload
    test('count no file for a refusal of the bytes', async () => {
        const visit = await opened()
        await forms.fill('network-bytes', networkOf(visit.form, ONE), 200 * MB)
        expect((await upload(visit, ONE)).status).toBe(429)
        expect(await forms.fits('network-uploads', networkOf(visit.form, ONE), 200)).toBe(true)
        await forms.fill('bytes', visit.form, 2048 * MB)
        expect((await upload(visit, OTHER)).status).toBe(429)
        expect(await forms.fits('uploads', visit.form, 400)).toBe(true)
    })

    // Bytes count in units of 4 KiB, each started one as a whole
    test('take 200 MB in an hour', async () => {
        const visit = await opened()
        await forms.fill('network-bytes', networkOf(visit.form, ONE), 200 * MB - UNIT)
        expect((await upload(visit, ONE, UNIT + 1)).status).toBe(429)
        expect((await upload(visit, ONE, UNIT)).status).toBe(200)
        expect((await upload(visit, ONE, 1)).status).toBe(429)
        expect((await upload(visit, OTHER, UNIT + 1)).status).toBe(200)
    })
})
