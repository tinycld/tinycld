// How many rules a person has, how much the rules send out of the server in one hour, and how long a package can take. To
// change a limit, change its number here: its text and the tests follow.

import type { Budget, Limit } from '@tinycld/core/server/internal/automation/budget'

/** Each number is 1 to 4,000, for the reason in `budget.ts`. That of a person is not below that of a rule. */
interface Counts {
    rule: number
    person: number
}

function hourly(name: Budget['name'], thing: string, { rule, person }: Counts): Budget {
    const limitOf = (count: number) => `limit of ${count} ${thing}${count === 1 ? '' : 's'} an hour`
    return {
        name,
        ofRule: { count: rule, reached: `This rule reached its ${limitOf(rule)}.` },
        ofPerson: { count: person, reached: `Your rules reached their ${limitOf(person)}.` },
    }
}

export const EMAILS = hourly('email', 'email', { rule: 20, person: 60 })
export const POSTS = hourly('webhook', 'webhook post', { rule: 60, person: 300 })

/**
 * For one call of `accepts` or `owners`, in ms. A job has 10 s, and there are few places for jobs: a function that does
 * not end must not hold them.
 */
export const PACKAGE_TIME = 2_000

/**
 * The records of one write that rules wait for. A record counts one time for each trigger that has a rule. The time of
 * the hook grows with this number, and all the `beforeCommit` hooks of a collection have 100 ms of CPU time together. See
 * "A large write" in `CONVERSION.md` for the measurement behind the number.
 */
export const MAX_EVENTS_OF_WRITE = 2_000

/** What a write above `MAX_EVENTS_OF_WRITE` gets. */
export function tooManyRecords(events: number, triggers: number) {
    const text = `This write has ${events} records, and a rule waits for them. The most is ${MAX_EVENTS_OF_WRITE}: write them in parts.`
    return triggers === 1
        ? text
        : `${text} A record counts one time for each of the ${triggers} triggers.`
}

/**
 * The personal rules of one person that are on for one trigger. One transaction writes all their runs for an event, so
 * the number is not above `MAX_RUNS`. Only after a failed attempt does a job cut the rules of a person. A rule of the
 * organization has no such limit: a job can stop after each one.
 */
const MOST_RULES = 100
export const RULES_OF_PERSON: Limit = {
    count: MOST_RULES,
    reached: `At most ${MOST_RULES} of your rules can be on for one trigger. Turn one off first.`,
}
