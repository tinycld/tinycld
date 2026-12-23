import { startErrorReports } from '@tinycld/core/client/internal/lib/error-reports'
import { loadSentry } from '@tinycld/core/client/internal/lib/sentry-library'
import { log } from '@tinycld/core/client/lib/logger'
import { endReports } from '@tinycld/core/client/lib/sentry'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

const FIRST = 'https://first.test'
const SECOND = 'https://second.test'
const PATH = '/api/core/public-config'

interface Call {
    url: string
    body: string
}

let calls: Call[] = []
let answers: Record<string, () => Promise<Response>> = {}

/** The answer of a server whose reports go to `https://<name>.reports.test`. */
const configOf = (name: string) => async () =>
    Response.json({
        product: 'tinycld',
        sentryDsn: `https://public@${name}.reports.test/7`,
        environment: 'production',
        org: { name: null, logoUrl: null, logoCrop: null },
        // A later version of the server can have more fields
        organization: 'Acme',
    })

const callsTo = (origin: string) => calls.filter(({ url }) => url.startsWith(origin))
const asked = (origin: string) => callsTo(origin).filter(({ url }) => url.endsWith(PATH)).length

// The first load of the library takes longer than the waits below
beforeAll(async () => void (await loadSentry()))

let stop = () => {}

function start(): void {
    stop = startErrorReports()
}

beforeEach(() => {
    vi.stubGlobal('__DEV__', false)
    calls = []
    answers = { [`${FIRST}${PATH}`]: configOf('first'), [`${SECOND}${PATH}`]: configOf('second') }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 0))
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string | Uint8Array }) => {
        const body = init?.body ?? ''
        calls.push({ url, body: typeof body === 'string' ? body : new TextDecoder().decode(body) })
        return answers[url]?.() ?? new Response('{}')
    })
    setActiveServer(FIRST)
})

afterEach(async () => {
    // Before the stubs go, because it uses them
    stop()
    vi.useRealTimers()
    await endReports()
    setActiveServer(null)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

test('the app asks after the first paint, and then sends what it kept', async () => {
    log.error('gizmos.start', new Error('early'))
    start()
    expect(calls).toEqual([])
    await vi.waitFor(() => expect(callsTo('https://first.reports.test')).toHaveLength(1))
    expect(callsTo('https://first.reports.test')[0]?.body).toContain('early')
    expect(asked(FIRST)).toBe(1)
})

test('it asks again when the server gave no answer', async () => {
    const answer = answers[`${FIRST}${PATH}`]
    let failures = 2
    answers[`${FIRST}${PATH}`] = async () => {
        failures -= 1
        if (failures === 1) throw new TypeError('Failed to fetch')
        if (failures === 0) return new Response('bad gateway', { status: 502 })
        return answer?.() ?? Response.error()
    }
    log.error('gizmos.start', new Error('early'))
    vi.useFakeTimers()
    start()
    await vi.advanceTimersByTimeAsync(60_000)
    vi.useRealTimers()
    await vi.waitFor(() => expect(callsTo('https://first.reports.test')).toHaveLength(1))
    expect(asked(FIRST)).toBe(3)
})

for (const [name, answer] of [
    ['has no such route', async () => new Response('not found', { status: 404 })],
    ['gives another answer', async () => new Response('<html></html>')],
] as const) {
    test(`it asks one time only when the server ${name}`, async () => {
        answers[`${FIRST}${PATH}`] = answer
        vi.useFakeTimers()
        start()
        await vi.advanceTimersByTimeAsync(600_000)
        expect(asked(FIRST)).toBe(1)
        expect(console.error).toHaveBeenCalledTimes(1)
    })
}

for (const status of [429, 500, 503]) {
    test(`it asks again after a minute when the server answers ${status}`, async () => {
        const answer = answers[`${FIRST}${PATH}`]
        answers[`${FIRST}${PATH}`] = async () =>
            asked(FIRST) < 3 ? new Response('{}', { status }) : (answer?.() ?? Response.error())
        vi.useFakeTimers()
        start()
        await vi.advanceTimersByTimeAsync(59_000)
        expect(asked(FIRST)).toBe(1)
        await vi.advanceTimersByTimeAsync(600_000)
        expect(asked(FIRST)).toBe(3)
        expect(console.error).toHaveBeenCalledTimes(1)
    })
}

test('no error of one server goes to the reports of another', async () => {
    start()
    await vi.waitFor(() => expect(asked(FIRST)).toBe(1))
    // The first answer can come after the change
    setActiveServer(SECOND)
    log.error('gizmos.send', new Error('of the second'))
    await vi.waitFor(() => expect(callsTo('https://second.reports.test')).toHaveLength(1))
    expect(callsTo('https://first.reports.test')).toEqual([])
})

test('a development build asks nothing', async () => {
    vi.stubGlobal('__DEV__', true)
    vi.useFakeTimers()
    start()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls).toEqual([])
})
