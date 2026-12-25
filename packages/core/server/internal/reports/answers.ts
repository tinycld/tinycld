// The refusals of the routes that run a report. A client reads the status: 400 a wrong request or definition, 403 no access,
// 408 out of time, 422 a name that does not exist.
import { NotBuilt } from '@tinycld/core/server/internal/reports/engine/compile/value'
import { ReadFailure } from '@tinycld/core/server/internal/reports/engine/read'
import { RunRefused } from '@tinycld/core/server/internal/reports/engine/run/refused'
import { ReaderRefused } from '@tinycld/core/server/internal/reports/reader-refused'
import {
    type Problem,
    type Refusal,
    Refused,
} from '@tinycld/core/shared/internal/reports/definition/problems'

type Problems = Readonly<Record<string, Problem>>

/** A route throws it to answer with a refusal. */
export class RouteRefused extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly problems?: Problems
    ) {
        super(message)
        this.name = 'RouteRefused'
    }
}

/** A wrong part of the request, by its path. */
export const wrongPart = (path: string, message: string, code = 'invalid') =>
    new RouteRefused(400, 'invalid_request', 'The request is not valid.', {
        [path]: { code, message },
    })

/** One answer for a report that is not there and for one that the reader cannot see, so an id tells nothing. */
export const noAccess = () => new RouteRefused(403, 'no_access', 'You cannot view this report.')

const AMOUNT = 'amount_too_large'

export function ofRefusal({ status, problems, more }: Refusal): RouteRefused {
    if (problems.spec?.code === AMOUNT) {
        return new RouteRefused(422, AMOUNT, 'An amount is too large to total.', problems)
    }
    const code = status === 422 ? 'unknown_name' : 'invalid_report'
    const message =
        status === 422
            ? 'The report names something that does not exist.'
            : 'The report is not valid.'
    const cut = more ? ` It has ${more} more problems.` : ''
    return new RouteRefused(status, code, `${message}${cut}`, problems)
}

const tooLate = () => new RouteRefused(408, 'timeout', 'The report took too long to run.')
const busy = () => new RouteRefused(503, 'server_busy', 'The server is busy. Try again.')
const fault = () => new RouteRefused(500, 'server_error', 'The report could not run.')

const codeOf = (error: unknown) =>
    error instanceof Error && 'code' in error ? error.code : undefined

const isStackEnd = (error: unknown) =>
    error instanceof RangeError && /call stack|stack overflow/i.test(error.message)

function ofFailure({ code }: ReadFailure): RouteRefused {
    if (code === 'too_slow') return tooLate()
    if (code === AMOUNT) {
        const message = 'An amount in the report is too large to total.'
        return ofRefusal({ status: 422, problems: { spec: { code, message } } })
    }
    if (code === 'too_many_rows') {
        const message = 'The report reads too many rows. Add a filter or choose a shorter period.'
        // A client shows the problems of a 400
        return new RouteRefused(400, code, message, { spec: { code, message } })
    }
    return fault()
}

/**
 * The refusal for an error of a run, and whether it is a fault that the log must have. No text of another error goes to the
 * reader: it can be one of SQLite or of a package.
 */
export function refusalOf(
    error: unknown,
    isGone = false
): { refusal: RouteRefused; isFault: boolean } {
    const known = (refusal: RouteRefused) => ({ refusal, isFault: refusal.status === 500 })
    if (error instanceof RouteRefused) return known(error)
    if (error instanceof RunRefused) return known(ofRefusal(error.refusal))
    if (error instanceof Refused) {
        const { status, path, code, message } = error
        return known(ofRefusal({ status, problems: { [path]: { code, message } } }))
    }
    if (error instanceof ReaderRefused) {
        return known(new RouteRefused(error.status, 'reader_refused', error.message))
    }
    if (error instanceof NotBuilt) {
        return known(
            new RouteRefused(501, 'not_built', 'This report needs a part that is not built yet.')
        )
    }
    // Before the errors of a read: after an abort, they have any form
    if (isGone) return known(new RouteRefused(499, 'aborted', 'The request was canceled.'))
    if (error instanceof ReadFailure) return known(ofFailure(error))
    if (error instanceof Error && error.name === 'TimeoutError') return known(tooLate())
    // The limits of a definition stop it before this, so it is a fault of ours, and the reader can still make it smaller
    if (isStackEnd(error)) {
        const message = 'The report has too many parts inside each other.'
        const refusal = new RouteRefused(400, 'too_deep', message, {
            spec: { code: 'too_deep', message },
        })
        return { refusal, isFault: true }
    }
    const code = codeOf(error)
    if (code === 'server_busy' || code === 'read_expired') return known(busy())
    return known(fault())
}

export function answerOf({ status, code, message, problems }: RouteRefused): Response {
    const headers = status === 503 ? { 'retry-after': '1' } : undefined
    return Response.json(
        { error: { code, message }, ...(problems && { problems }) },
        { status, headers }
    )
}
