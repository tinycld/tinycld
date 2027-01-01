import { newId } from '@ferrobase/client'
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
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'

// The uploads of a form that are open at one time, and a body that comes too slowly.
const MB = 1024 * 1024
const HOUR = 60 * 60 * 1000
const PLACES = 12
const HTML = '<!DOCTYPE html><html><body></body></html>'
// The rule of the server for a slow body counts real time, so these tests make it short: 5 s in place of 30 s, and
// 1,000 bytes for each second in place of 16 KiB
const SHORT_RULE = {
    FERROBASE_ROUTES_STREAM_GRACE_MS: '5000',
    FERROBASE_ROUTES_STREAM_MIN_BYTES_PER_SECOND: '1000',
}

let forms: FormsServer
let server: TestServer
let clients: ReturnType<typeof testClients>
let admin: Awaited<ReturnType<ReturnType<typeof testClients>['signIn']>>

beforeAll(async () => {
    forms = await startFormsServer(SHORT_RULE)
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

/** An upload that stays open however long the steps of a test take: it sends well above the least rate. */
function held(visit: Opened, name?: string) {
    const open = started(visit, name)
    const beat = setInterval(() => open.call.write(new Uint8Array(1024)), 200)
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

/**
 * When the latest place ends. No route gives it: the server keeps it in its own table. The rows of ended places of the
 * tests before stay there with an older time.
 */
function leaseEnd(): number {
    const [latest] = query(
        forms.directory,
        "SELECT max(expires_at) AS at FROM _kv WHERE key LIKE 'forms.uploading%'"
    )
    return Number(latest?.at)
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
        // Each of the others has its refusal before the drop: one that the server takes later would get a free place.
        // The answer can be lost, because the client still writes
        let ended = 0
        const count = () => {
            ended += 1
        }
        for (const { answer } of open) answer.then(count, count)
        await places(visit, 4)
        await untilPasses(async () => expect(ended).toBe(PLACES - 4))
        const refused = await send(one, 'a')
        expect(refused.status).toBe(503)
        expect(refused.headers.get('retry-after')).toBe('10')
        expect((await send(visit, 'a')).status).toBe(200)
        for (const upload of open) upload.drop()
        await places(visit, 0)
        await untilPasses(async () => expect(await forms.networkPlaces()).toBe(0))
        expect((await send(one, 'a')).status).toBe(200)
    })

    // Else one network could hold each place of the server, through the links of some forms
    test('are at most 4 of one network on all forms together', async () => {
        const visit = await opened()
        const other = await opened()
        const headers = { 'X-Forwarded-For': '203.0.113.10' }
        const from = (opened: Opened) => ({ ...opened, upload: { ...opened.upload, headers } })
        const open = Array.from({ length: 4 }, () => held(from(visit)))
        await places(visit, 4)
        expect((await send(from(other), 'a')).status).toBe(503)
        const another = { 'X-Forwarded-For': '203.0.113.11' }
        const elsewhere = { ...other, upload: { ...other.upload, headers: another } }
        expect((await send(elsewhere, 'a')).status).toBe(200)
        for (const upload of open) upload.drop()
        await places(visit, 0)
        await untilPasses(async () => expect(await forms.networkPlaces()).toBe(0))
        expect((await send(from(other), 'a')).status).toBe(200)
    })

    // A request with no address has no network: all visitors then share only the limits of the form
    test('have no limit of a network when the address is not known', async () => {
        const visit = await opened()
        expect(await forms.anonymous(visit.form)).toEqual({ places: PLACES, allowed: [true, true] })
        await places(visit, 0)
    })

    test('do not take a place again for a part that is read after its end', async () => {
        const visit = await opened()
        expect(await forms.keepAfterFree(visit.form)).toBe(0)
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

    // The server ends the call from outside, while the route gets the cut body. So its `finally` can free none, one or both
    // of the places. Only the end of the lease is sure
    test('is ended by the server, and holds no place 60 s later', async () => {
        const visit = await opened()
        const open = started(visit)
        await places(visit, 1)
        expect(await open.answer).toMatchObject({
            status: 408,
            body: { error: { code: 'request_timeout' } },
        })
        expect(storedNames()).not.toContain('slow.txt')
        await server.clock.advance(60_000)
        expect(await forms.places(visit.form)).toBe(0)
        expect(await forms.networkPlaces()).toBe(0)
    })

    test('that never frees its places holds them, and they end by themselves 60 s later', async () => {
        const visit = await opened()
        await forms.takeAndLeave(visit.form)
        expect(await forms.places(visit.form)).toBe(1)
        expect(await forms.networkPlaces()).toBe(1)
        await server.clock.advance(30_000)
        expect(await forms.places(visit.form)).toBe(1)
        expect(await forms.networkPlaces()).toBe(1)
        await server.clock.advance(30_000)
        expect(await forms.places(visit.form)).toBe(0)
        expect(await forms.networkPlaces()).toBe(0)
    })

    test('at a good speed keeps its places for 100 s', async () => {
        const visit = await opened()
        const open = held(visit)
        await places(visit, 1)
        for (let step = 0; step < 4; step++) {
            const before = leaseEnd()
            await server.clock.advance(25_000)
            // The route renews the places at a part that it reads after the new time
            await untilPasses(async () => expect(leaseEnd()).toBeGreaterThan(before))
        }
        expect(await forms.places(visit.form)).toBe(1)
        expect(await forms.networkPlaces()).toBe(1)
        open.drop()
        await places(visit, 0)
    })
})
