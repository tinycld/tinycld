import { log } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { withinTime } from '@tinycld/core/server/internal/time-limit'

/** For all the functions of a package that one run of a job calls. A job has 10 s. */
export const PACKAGE_LIMIT_MS = 5_000

/** What the function gives, or null after its one line in the log. The text of its error can have the evidence. */
export async function callPackage<T>(
    app: string,
    call: string,
    limitMs: number,
    run: () => Promise<T>
): Promise<{ value: T } | null> {
    try {
        return { value: await withinTime(limitMs, run) }
    } catch (error) {
        const kind = kindOfError(error)
        log.error('classifier.package', 'a function of a package failed', { app, call, ...kind })
        return null
    }
}
