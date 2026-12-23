import { hideFailureTexts, textOfDetail } from '@tinycld/core/client/internal/lib/failure-text'
import type { PublicConfig } from '@tinycld/core/client/internal/lib/public-config'
import { runningBuild } from '@tinycld/core/client/internal/lib/running-build'
import { loadSentry } from '@tinycld/core/client/internal/lib/sentry-library'
import { scrub, scrubEvent } from '@tinycld/core/client/internal/lib/sentry-scrub'
import type { LogLevel } from '@tinycld/core/client/lib/core-config'

// Only its types: `sentry-library` loads it
type SentryLibrary = typeof import('@sentry/react-native')

type Extra = Record<string, unknown>

/** One call of the log. */
export interface LogRecord {
    level: LogLevel
    context: string
    /** The text of the call, or the error itself for `log.error`. */
    detail: unknown
    extra?: Extra
    /** It is a report of its own. Each record is also a breadcrumb of the later reports. */
    isEvent: boolean
}

interface KeptRecord extends LogRecord {
    /** Milliseconds: a kept record goes out later than its call. */
    time: number
}

export const MAX_KEPT_RECORDS = 100

const SENTRY_LEVEL = { debug: 'debug', info: 'info', warn: 'warning', error: 'error' } as const

let library: SentryLibrary | null = null
/** The server wants no reports. */
let isOff = false
let kept: KeptRecord[] = []
/** It changes at each `endReports`, so that a start that was on its way ends. */
let generation = 0
/** The end of the last reports. */
let ending: Promise<unknown> = Promise.resolve()

/** True when the reports get each record. */
export const isReporting = (): boolean => library !== null

function send(sentry: SentryLibrary, record: KeptRecord): void {
    const { level, context, detail, extra, isEvent, time } = record
    const timestamp = time / 1000
    if (isEvent) {
        sentry.withScope(scope => {
            scope.setTag('context', context)
            scope.setLevel(SENTRY_LEVEL[level])
            if (extra !== undefined) scope.setExtras(extra)
            scope.addEventProcessor(event => ({ ...event, timestamp }))
            if (level === 'error') sentry.captureException(detail)
            else sentry.captureMessage(String(detail))
        })
    }
    // After the event, which else has itself as its last breadcrumb
    sentry.addBreadcrumb({
        category: context,
        message: textOfDetail(detail),
        level: SENTRY_LEVEL[level],
        data: extra,
        timestamp,
    })
}

/** A getter in `extra` can throw, and a line of the log must not throw into the app. */
function cleanExtra(extra: Extra | undefined): Extra | undefined {
    try {
        return scrub(extra)
    } catch {
        return { unreadable: 'A value of this line could not be read' }
    }
}

/** Sends a record. Before the answer of the server it keeps the last ones, and `startReports` sends them. */
export function report(record: LogRecord): void {
    if (isOff) return
    // Here and not only in `beforeSend`: the library first changes an error in `extra` into an object with its message
    const timed = { ...record, extra: cleanExtra(record.extra), time: Date.now() }
    if (library !== null) send(library, timed)
    else kept = [...kept, timed].slice(-MAX_KEPT_RECORDS)
}

/** An event for a message below the level of the log. */
export function captureMessageToSentry(
    context: string,
    level: Exclude<LogLevel, 'error'>,
    message: string,
    extra?: Extra
): void {
    report({ level, context, detail: message, extra, isEvent: true })
}

function initialize(sentry: SentryLibrary, dsn: string, environment: string): void {
    sentry.init({
        dsn,
        environment,
        release: runningBuild === null ? undefined : `tinycld@${runningBuild}`,
        attachStacktrace: true,
        // No tracing: `beforeSend` does not see its events, so their addresses would go out with their tokens
        // The handlers of the library also report what nothing caught, with no call of `logFailure`
        beforeSend: (event, hint) => scrubEvent(hideFailureTexts(event, hint.originalException)),
        beforeBreadcrumb: scrub,
        // The native library sends the report of a native crash itself, with no `beforeSend`. So it must make no
        // breadcrumb of its own: the one of a request has the address, and the one of a touch on iOS has the text of the
        // view. The breadcrumbs of `send` are in that report too, and they are scrubbed. The library has no option for
        // the touches on Android.
        enableNetworkBreadcrumbs: false,
        enableAutoBreadcrumbTracking: false,
        enableSystemEventBreadcrumbs: false,
        enableActivityLifecycleBreadcrumbs: false,
        enableAppLifecycleBreadcrumbs: false,
        enableNetworkEventBreadcrumbs: false,
        enableAppComponentBreadcrumbs: false,
        // The native library also sends the sessions with no scrub. They say when a person uses the app
        enableAutoSessionTracking: false,
        integrations: defaults => [
            ...defaults.filter(({ name }) => name !== 'Breadcrumbs'),
            // `send` already makes a breadcrumb of each event. One of `dom` holds the label of the element, which can be
            // the name of a person or of a record. One of `console` holds the text of each error that React writes there.
            sentry.breadcrumbsIntegration({ sentry: false, dom: false, console: false }),
        ],
    })
    if (sentry.getClient()?.getDsn() === undefined) throw new Error('The DSN is not valid')
}

function stopKeeping(): void {
    isOff = true
    kept = []
}

/**
 * Starts the reports as the server asks, and sends the records that wait. With no DSN, nothing is kept from now on. When
 * the library does not load, it rejects and the records stay.
 */
export async function startReports(
    { sentryDsn, environment }: Pick<PublicConfig, 'sentryDsn' | 'environment'>,
    load: () => Promise<SentryLibrary> = loadSentry
): Promise<void> {
    if (sentryDsn === null) {
        stopKeeping()
        return
    }
    const started = generation
    const sentry = await load()
    // On native, the end of `close` closes the native library, which would also end the reports that start here
    await ending
    if (started !== generation) return
    try {
        initialize(sentry, sentryDsn, environment)
    } catch (error) {
        stopKeeping()
        // Not the log, which would give it to the reports
        console.error('[core.reports]', error)
        return
    }
    library = sentry
    isOff = false
    const waiting = kept
    kept = []
    for (const record of waiting) send(sentry, record)
}

/** For a change of the server: the errors of one must not go to the reports of another. */
export async function endReports(): Promise<void> {
    generation += 1
    const ended = library
    library = null
    isOff = false
    kept = []
    // The breadcrumbs are in the scope, which stays when the client closes
    ended?.getIsolationScope().clear()
    // `close` catches its failure and does not reject
    ending = Promise.all([ending, ended?.close()])
    await ending
}
