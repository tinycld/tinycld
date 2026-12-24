// How long the conditions may take. The search in a text has no `await`, and Ferrobase ends a call after 1 s of JS with
// no wait. A job that ends in this way starts no rule of the event at all.
//
// Each answer of the server, such as that of a read of `db`, starts this second again. An `await` of a value that is
// there already does not.

import { TooSlowError } from '@tinycld/core/shared/internal/lib/automation/evaluate'

/**
 * For the conditions of one rule on one record. `evaluate` reads the owner of the rule before them, so each rule of an
 * event has its own second.
 */
export const RULE_TIME = 500
/**
 * For the conditions of all the personal rules of one person on one event. The job of the event has a limit too, and
 * the rules of one person must not use the time of all the others. No rule starts after it, but the last one that
 * started has its full `RULE_TIME`: only then its failure is its own.
 */
export const OWNER_TIME = 1_000
/** For the conditions of one dry run, on all its records. */
export const DRY_RUN_TIME = 800

/** Runs an evaluation in a time. `isLate` says when it must stop. */
export type ConditionTime = <T>(evaluate: (isLate: () => boolean) => T) => T

/**
 * Counts the time of the evaluations only, and not that of the reads between them. When the time is used, it starts no
 * evaluation and throws a `TooSlowError`.
 *
 * `Date.now()` also moves during a search. On a test server it is the time of the system plus the time that
 * `server.clock` was moved, so only a test that moves the clock during an evaluation makes it late.
 *
 * `spent` has the time that is used. A caller gives it when a next job goes on with the same time.
 */
export function conditionTime(limit: number, spent = { ms: 0 }): ConditionTime {
    return evaluate => {
        if (spent.ms >= limit) throw new TooSlowError()
        const start = Date.now()
        try {
            return evaluate(() => spent.ms + Date.now() - start >= limit)
        } finally {
            spent.ms += Date.now() - start
        }
    }
}
