// How long the conditions may take. The search in a text has no `await`, and Ferrobase ends a call after 1 s of JS with
// no wait. A job that ends in this way starts no rule of the event at all.
//
// Each answer of the server, such as that of a read of `db`, starts this second again. An `await` of a value that is
// there already does not.

/**
 * For the conditions of one rule on one record. `evaluate` reads the owner of the rule before them, so each rule of an
 * event has its own second.
 */
export const RULE_TIME = 500
/** For the conditions of one dry run, on all its records. */
export const DRY_RUN_TIME = 800

/**
 * Counts the time of the evaluations only, and not that of the reads between them. `Date.now()` also moves during a
 * search. On a test server it is the time of the system plus the time that `server.clock` was moved, so only a test that
 * moves the clock during an evaluation makes it late.
 */
export function conditionTime(limit: number) {
    let used = 0
    return <T>(evaluate: (isLate: () => boolean) => T): T => {
        const start = Date.now()
        try {
            return evaluate(() => used + Date.now() - start >= limit)
        } finally {
            used += Date.now() - start
        }
    }
}
