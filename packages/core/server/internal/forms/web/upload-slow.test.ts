import { newId } from '@ferrobase/client'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import { type TestServer, untilPasses } from '@tinycld/core/server/internal/test-server'
import {
    type Answer,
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
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'

// The uploads of a form that are open at one time, and a body that comes too slowly.
const MB = 1024 * 1024
const HOUR = 60 * 60 * 1000
const PLACES = 12
const HTML = '<!DOCTYPE html><html><body></body></html>'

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

const storedNames = () => query(forms.directory, 'SELECT name FROM _files').map(row => row.name)

interface Opened {
    form: Form
    upload: Omit<Upload, 'body'>
}

async function opened(): Promise<Opened> {
    const form = await publishForm(admin, {}, FIELDS)
    const stamp = await oldStamp(server, form)
    return { form, upload: { stamp, client: newId() } }
}

const send = ({ form, upload }: Opened, body: BodyInit, rest: Partial<Upload> = {}) =>
    uploadFile(server, form, 'docs', { ...upload, body, ...rest })

/** An upload that has sent one byte, and no end. */
function started({ form, upload }: Opened, name = 'slow.txt') {
    const open = openUpload(server, form, 'docs', { ...upload, name })
    open.call.write('a')
    return open
}

const beats = new Set<ReturnType<typeof setInterval>>()

afterEach(() => {
    for (const beat of beats) clearInterval(beat)
    beats.clear()
})

/**
 * An upload that stays open however long the steps of a test take. It sends 1 MB at once, so that no average can end it
 * for a minute, and then a byte each second, so that no silence does.
 */
function held(visit: Opened, name?: string) {
    const open = started(visit, name)
    open.call.write(new Uint8Array(MB))
    const beat = setInterval(() => open.call.write('a'), 1_000)
    beats.add(beat)
    const end = () => clearInterval(beat)
    return {
        ...open,
        end,
        drop: () => {
            end()
            open.drop()
        },
    }
}

const places = ({ form }: Opened, count: number) =>
    untilPasses(async () => expect(await forms.places(form)).toBe(count))

/** Does `step` again and again until the server answers. */
async function untilAnswered(answer: Promise<Answer>, step: () => Promise<unknown>) {
    let isAnswered = false
    const end = answer.finally(() => {
        isAnswered = true
    })
    for (let i = 0; i < 40 && !isAnswered; i++) {
        await step()
        await Promise.race([end, new Promise(resolve => setTimeout(resolve, 100))])
    }
    expect(isAnswered).toBe(true)
    return end
}

const tooSlow = {
    status: 408,
    body: {
        error: {
            code: 'too_slow',
            message: 'slow.txt is uploading too slowly. Try again on a better connection.',
            errors: { 'answers.docs': expect.any(String) },
        },
    },
}

describe('the uploads of a form at one time', () => {
    test('are at most 12, and a refused one counts in no limit', async () => {
        const visit = await opened()
        const other = await opened()
        const open = Array.from({ length: PLACES }, () => held(visit))
        await places(visit, PLACES)
        const last = await send(visit, 'a')
        expect(last.status).toBe(503)
        expect(last.headers.get('retry-after')).toBe('10')
        expect(await last.json()).toMatchObject({ error: { code: 'busy' } })
        expect((await send(other, 'a')).status).toBe(200)
        // The 12 are counted and the 13th is not: 388 of 400 are left
        expect(await forms.fits('uploads', visit.form, 388)).toBe(true)
        for (const upload of open) upload.drop()
        await places(visit, 0)
        expect(storedNames()).not.toContain('slow.txt')
    })

    // Else one network could keep each other visitor out, with slow uploads and no other work
    test('are at most 4 of one network, and another network still uploads', async () => {
        const visit = await opened()
        const headers = { 'X-Forwarded-For': '203.0.113.9' }
        const one = { ...visit, upload: { ...visit.upload, headers } }
        const open = Array.from({ length: PLACES }, () => held(one))
        await places(visit, 4)
        const refused = await send(one, 'a')
        expect(refused.status).toBe(503)
        expect(refused.headers.get('retry-after')).toBe('10')
        expect((await send(visit, 'a')).status).toBe(200)
        for (const upload of open) upload.drop()
        await places(visit, 0)
        await untilPasses(async () => expect(await forms.networkPlaces(visit.form)).toBe(0))
        expect((await send(one, 'a')).status).toBe(200)
    })

    // A request with no address has no network: all visitors then share only the limits of the form
    test('have no limit of a network when the address is not known', async () => {
        const visit = await opened()
        expect(await forms.anonymous(visit.form)).toEqual({ places: PLACES, allowed: [true, true] })
        await places(visit, 0)
    })

    test('free their place when they end', async () => {
        const visit = await opened()
        expect((await send(visit, 'a')).status).toBe(200)
        await places(visit, 0)
        const refused = await uploadFile(server, visit.form, 'cv', { ...visit.upload, body: HTML })
        expect(refused.status).toBe(400)
        await places(visit, 0)
        const cut = openUpload(server, visit.form, 'docs', visit.upload)
        cut.call.write(new Uint8Array(10 * MB + 1))
        expect((await cut.answer).status).toBe(413)
        await places(visit, 0)
        const gone = held(visit)
        await places(visit, 1)
        gone.drop()
        await places(visit, 0)
    })
})

describe('a slow upload', () => {
    test('that ends before its length is told that it was cut', async () => {
        const visit = await opened()
        // A length that the beats never reach
        const headers = { 'Content-Length': String(2 * MB) }
        const open = held({ ...visit, upload: { ...visit.upload, headers } }, 'cut.txt')
        await places(visit, 1)
        // The client closes its side only, and still reads
        open.end()
        open.call.socket?.end()
        expect(await open.answer).toMatchObject({
            status: 400,
            body: { error: { code: 'upload_cut' } },
        })
        await places(visit, 0)
        expect(storedNames()).not.toContain('cut.txt')
    })

    test('ends after 20 s with no byte, and leaves no file', async () => {
        const visit = await opened()
        const open = started(visit)
        await places(visit, 1)
        const answer = await untilAnswered(open.answer, () => server.clock.advance(21_000))
        expect(answer).toMatchObject(tooSlow)
        await places(visit, 0)
        expect(storedNames()).not.toContain('slow.txt')
    })

    test('ends when its average is too low, also with a byte each 10 s', async () => {
        const visit = await opened()
        const open = started(visit)
        await places(visit, 1)
        const answer = await untilAnswered(open.answer, async () => {
            await server.clock.advance(10_000)
            open.call.write('a')
        })
        expect(answer).toMatchObject(tooSlow)
        await places(visit, 0)
        expect(storedNames()).not.toContain('slow.txt')
    })
})
