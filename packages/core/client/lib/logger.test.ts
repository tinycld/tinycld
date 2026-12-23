import { FerrobaseError } from '@ferrobase/client'
import { SignInError } from '@tinycld/core/client/lib/auth'
import { __resetCoreConfigForTests, configureCore } from '@tinycld/core/client/lib/core-config'
import { captureException, logDefect } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import {
    captureMessageToSentry,
    endReports,
    MAX_KEPT_RECORDS,
    startReports,
} from '@tinycld/core/client/lib/sentry'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// The real library, with a network that keeps what goes out
const DSN = 'https://public@reports.test/7'

interface SentEvent {
    level: string
    message?: string
    timestamp: number
    environment: string
    tags: Record<string, string>
    extra: Record<string, unknown>
    exception?: { values: { type: string; value: string; stacktrace?: { frames: object[] } }[] }
    breadcrumbs?: { category: string; message: string; level: string; data?: object }[]
}

const isEvent = (item: object): item is SentEvent => 'event_id' in item && 'environment' in item

let sent: { url: string; body: string }[] = []

/** The events in the envelopes: each line of an envelope is one JSON value. */
const events = (): SentEvent[] =>
    sent.flatMap(({ body }) =>
        body
            .split('\n')
            .filter(line => line !== '')
            .map((line): object => JSON.parse(line))
            .filter(isEvent)
    )

const start = (environment = 'production') => startReports({ sentryDsn: DSN, environment })
const eventsAfter = (count: number) =>
    vi.waitFor(() => {
        expect(events()).toHaveLength(count)
        return events()
    })

let consoleError: ReturnType<typeof vi.spyOn>

beforeEach(() => {
    vi.stubGlobal('__DEV__', false)
    sent = []
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', async (url: string, { body }: { body: string | Uint8Array }) => {
        const text = typeof body === 'string' ? body : new TextDecoder().decode(body)
        sent.push({ url, body: text })
        return new Response('{}')
    })
})

afterEach(async () => {
    await endReports()
    __resetCoreConfigForTests()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe('the records before the answer of the server', () => {
    test('go out after it, with their own time', async () => {
        vi.useFakeTimers({ now: Date.UTC(2027, 0, 2), toFake: ['Date'] })
        log.info('gizmos.compose', 'draft saved', { draftId: 'd1' })
        log.error('gizmos.send', new TypeError('boom'), { messageId: 'm1' })
        vi.setSystemTime(Date.UTC(2027, 0, 3))
        expect(sent).toEqual([])

        await start('staging')
        const [event] = await eventsAfter(1)
        expect(sent[0]?.url).toContain('https://reports.test/api/7/envelope/')
        expect(event).toMatchObject({
            level: 'error',
            environment: 'staging',
            timestamp: Date.UTC(2027, 0, 2) / 1000,
            tags: { context: 'gizmos.send' },
            extra: { messageId: 'm1' },
        })
        expect(event?.exception?.values[0]).toMatchObject({ type: 'TypeError', value: 'boom' })
        expect(event?.exception?.values[0]?.stacktrace?.frames.length).toBeGreaterThan(0)
        expect(event?.breadcrumbs).toMatchObject([
            { category: 'gizmos.compose', message: 'draft saved', data: { draftId: 'd1' } },
        ])
    })

    test('are at most 100, and the oldest go', async () => {
        for (let n = 0; n <= MAX_KEPT_RECORDS; n++) log.info('gizmos.count', `number ${n}`)
        log.error('gizmos.end', new Error('end'))
        await start()
        const [event] = await eventsAfter(1)
        const texts = event?.breadcrumbs?.map(({ message }) => message)
        expect(MAX_KEPT_RECORDS).toBe(100)
        expect(texts).toHaveLength(99)
        expect(texts?.[0]).toBe('number 2')
    })

    test('are lost when the server wants no reports', async () => {
        log.error('gizmos.send', new Error('before'))
        await startReports({ sentryDsn: null, environment: 'production' })
        log.error('gizmos.send', new Error('after'))
        // Only a test can start again. It shows that nothing was kept.
        await start()
        log.error('gizmos.send', new Error('later'))
        const [event] = await eventsAfter(1)
        expect(event?.exception?.values[0]?.value).toBe('later')
    })

    test('stay when the load of the library fails, and go out after the next start', async () => {
        log.error('gizmos.send', new Error('boom'))
        const load = () => Promise.reject(new TypeError('Failed to fetch'))
        await expect(
            startReports({ sentryDsn: DSN, environment: 'production' }, load)
        ).rejects.toThrow('Failed to fetch')
        expect(sent).toEqual([])
        await start()
        const [event] = await eventsAfter(1)
        expect(event?.exception?.values[0]?.value).toBe('boom')
    })

    test('do not go to the server that the user changes to', async () => {
        log.error('gizmos.send', new Error('of the first server'))
        await endReports()
        await start()
        log.error('gizmos.send', new Error('of the second server'))
        const [event] = await eventsAfter(1)
        expect(event?.exception?.values[0]?.value).toBe('of the second server')
    })

    // On native, the end of `close` closes the native library, also when the next start came before it
    test('wait until the reports to the last server ended', async () => {
        const sentry = await import('@sentry/react-native')
        const closing = Promise.withResolvers<void>()
        const init = vi.fn(sentry.init)
        const load = async () => ({ ...sentry, init, close: () => closing.promise })
        const config = { sentryDsn: DSN, environment: 'production' }
        await startReports(config, load)
        const ended = endReports()
        // A second change of the server, which has no reports to end
        void endReports()
        const started = startReports(config, load)
        log.error('gizmos.send', new Error('of the next server'))
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(init).toHaveBeenCalledTimes(1)
        expect(sent).toEqual([])

        closing.resolve()
        await Promise.all([ended, started])
        expect(init).toHaveBeenCalledTimes(2)
        const [event] = await eventsAfter(1)
        expect(event?.exception?.values[0]?.value).toBe('of the next server')
    })
})

describe('the log', () => {
    test('below the level a call is only a breadcrumb', async () => {
        await start()
        log.debug('gizmos.compose', 'one')
        log.info('gizmos.compose', 'two')
        log.warn('gizmos.imap', 'three', { attempt: 2 })
        const [event] = await eventsAfter(1)
        expect(event).toMatchObject({
            level: 'warning',
            message: 'three',
            tags: { context: 'gizmos.imap' },
            extra: { attempt: 2 },
        })
        expect(event?.breadcrumbs?.map(({ message, level }) => [message, level])).toEqual([
            ['one', 'debug'],
            ['two', 'info'],
        ])
    })

    test('the config can lower the level', async () => {
        configureCore({ brandName: 'Test', logLevel: 'debug' })
        await start()
        log.debug('gizmos.compose', 'one')
        const [event] = await eventsAfter(1)
        expect(event).toMatchObject({ level: 'debug', message: 'one' })
    })

    test('each event is a breadcrumb of the next one, one time', async () => {
        await start()
        log.warn('gizmos.imap', 'first')
        log.error('gizmos.send', new Error('second'))
        log.error('gizmos.send', new Error('third'))
        const third = (await eventsAfter(3)).at(-1)
        expect(third?.breadcrumbs?.map(({ category, message }) => [category, message])).toEqual([
            ['gizmos.imap', 'first'],
            ['gizmos.send', 'second'],
        ])
    })

    test('a message can be an event below the level', async () => {
        await start()
        captureMessageToSentry('gizmos.window', 'info', 'a second window', { count: 2 })
        const [event] = await eventsAfter(1)
        expect(event).toMatchObject({ level: 'info', message: 'a second window' })
    })

    test('the helpers of lib/errors use it', async () => {
        await start()
        captureException('gizmos.send', new Error('one'))
        logDefect('save a gizmo', new Error('two'))
        const tags = (await eventsAfter(2)).map(({ tags: { context } }) => context)
        expect(tags).toEqual(['gizmos.send', 'mutation.error'])
    })

    test('no secret and no private value leaves the app', async () => {
        await start()
        log.info('gizmos.link', 'opened https://x.test/a/setup#token=secret-1', {
            file: '/api/files/1?exp=1&sig=secret-2',
            headers: { Cookie: '__Host-fb_refresh=secret-3' },
        })
        const error = new Error('refused: Authorization: Bearer secret-4')
        log.error('gizmos.send', error, { url: '/f?token=secret-5', email: 'secret-6@x.test' })
        await eventsAfter(1)
        const text = sent.map(({ body }) => body).join('\n')
        expect(text).toContain('https://x.test/a/setup')
        expect(text).not.toContain('secret-')
    })

    test('a value that cannot be read does not throw into the app, and the report goes out', async () => {
        await start()
        const extra = {
            get gizmo(): string {
                throw new Error('no gizmo')
            },
        }
        expect(() => log.warn('gizmos.send', 'refused', extra)).not.toThrow()
        const [event] = await eventsAfter(1)
        expect(event).toMatchObject({
            message: 'refused',
            extra: { unreadable: 'A value of this line could not be read' },
        })
    })

    // The native library makes these itself, and the scrub does not see them
    test('the breadcrumbs and the sessions of the native library are off', async () => {
        const sentry = await import('@sentry/react-native')
        const init = vi.fn(sentry.init)
        await startReports({ sentryDsn: DSN, environment: 'production' }, async () => ({
            ...sentry,
            init,
        }))
        expect(init).toHaveBeenCalledWith(
            expect.objectContaining({
                enableNetworkBreadcrumbs: false,
                enableAutoBreadcrumbTracking: false,
                enableSystemEventBreadcrumbs: false,
                enableActivityLifecycleBreadcrumbs: false,
                enableAppLifecycleBreadcrumbs: false,
                enableNetworkEventBreadcrumbs: false,
                enableAppComponentBreadcrumbs: false,
                enableAutoSessionTracking: false,
            })
        )
    })

    // A route or a rule writes the text of these errors for the user, with values of the record in it
    describe('the text of a refusal of the server', () => {
        const refusal = () =>
            new FerrobaseError('rejected', 'Ada is on leave', undefined, { reason: 'on_leave' })
        const text = () => sent.map(({ body }) => body).join('\n')
        const errorValues = ([event]: SentEvent[]) =>
            event?.exception?.values.map(({ value }) => value)

        test('is not in the report of an error that nothing caught', async () => {
            await start()
            // The library has such a handler for the page. It gives the error itself in the hint.
            const sentry = await import('@sentry/react-native')
            sentry.captureException(refusal(), { mechanism: { handled: false } })
            expect(errorValues(await eventsAfter(1))).toEqual(['the request failed (on_leave)'])
            expect(text()).not.toContain('Ada')
        })

        test('is not there as the cause of another error', async () => {
            await start()
            log.error('gizmos.send', new Error('no send', { cause: refusal() }))
            const values = errorValues(await eventsAfter(1))
            expect(values).toHaveLength(2)
            expect(values).toContain('no send')
            expect(values).toContain('the request failed (on_leave)')
            expect(text()).not.toContain('Ada')
        })

        test('is not there as one of the errors of another error', async () => {
            await start()
            log.error('gizmos.send', new AggregateError([refusal(), new Error('one')], 'no send'))
            const values = errorValues(await eventsAfter(1))
            expect(values).toHaveLength(3)
            expect(values).toContain('the request failed (on_leave)')
            expect(text()).not.toContain('Ada')
        })

        test('is not in the values that go with a line of the log', async () => {
            await start()
            log.warn('gizmos.send', 'refused', { error: refusal(), all: [{ error: refusal() }] })
            log.warn('gizmos.send', 'later')
            const [event] = await eventsAfter(2)
            const error = 'the request failed (on_leave)'
            expect(event?.extra).toMatchObject({ error, all: [{ error }] })
            expect(text()).not.toContain('Ada')
        })

        test('is not there after the sign-in made an error of its own from it', async () => {
            await start()
            const failed = new SignInError('banned', { text: 'Ada is on leave' })
            log.error('gizmos.send', failed, { failed })
            log.error('gizmos.send', new Error('later'))
            const values = errorValues(await eventsAfter(2))
            expect(values).toEqual(['the request failed (banned)'])
            expect(text()).not.toContain('Ada')
        })

        test('is not in the breadcrumbs of a later report', async () => {
            await start()
            log.error('gizmos.send', refusal())
            console.error(refusal())
            log.error('gizmos.send', new Error('later'))
            await eventsAfter(2)
            expect(text()).not.toContain('Ada')
        })
    })

    test('a release writes an error to the console only while nothing sends it', async () => {
        const lines = (['debug', 'info', 'warn'] as const).map(level =>
            vi.spyOn(console, level).mockImplementation(() => {})
        )
        const failure = new Error('boom')
        log.debug('gizmos.a', 'a')
        log.info('gizmos.b', 'b')
        log.warn('gizmos.c', 'c')
        log.error('gizmos.send', failure)
        expect(consoleError.mock.calls).toEqual([['[gizmos.send]', failure]])
        await start()
        log.error('gizmos.send', failure)
        expect(consoleError).toHaveBeenCalledTimes(1)
        for (const line of lines) expect(line).not.toHaveBeenCalled()
    })

    test('a development build writes each line to the console', () => {
        vi.stubGlobal('__DEV__', true)
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        log.info('gizmos.b', 'b', { id: '1' })
        expect(info.mock.calls).toEqual([['[gizmos.b]', 'b', { id: '1' }]])
    })

    test('a DSN that is none sends nothing, and the console says so', async () => {
        await startReports({ sentryDsn: 'not-a-dsn', environment: 'production' })
        const lines = consoleError.mock.calls.map(call => call.map(String).join(' '))
        expect(lines.join('\n')).toContain('[core.reports] Error: The DSN is not valid')
        log.error('gizmos.send', new Error('boom'))
        expect(consoleError.mock.lastCall?.[0]).toBe('[gizmos.send]')
        expect(sent).toEqual([])
    })
})
