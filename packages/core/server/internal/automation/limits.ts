// How many rules a person has, how much the rules send out of the server in one hour, and how long a package can take. To
// change a limit, change its number here: its text and the tests follow.

import type { Budget, Limit } from '@tinycld/core/server/internal/automation/budget'
import { MAX_PLAN_COST } from '@tinycld/core/server/internal/automation/memory-cost'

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

/**
 * What the person who writes gets above `MAX_EVENTS_OF_WRITE`. A rule can be of another person, so the text names none.
 * It is true for one rule and for more. `operations` has the one of each trigger with a rule. With more than one trigger,
 * `events` is not the number of the records.
 */
export function tooManyRecords(
    collection: string,
    events: number,
    operations: readonly ('create' | 'update' | 'delete')[]
) {
    const most = `The most is ${MAX_EVENTS_OF_WRITE} at one time.`
    const ofOther = 'A rule can be of another person.'
    if (operations.length > 1) {
        return `This write makes ${events} events for the rules of ${collection}. ${most} Turn off the rules for them, or change fewer records at one time. ${ofOther}`
    }
    const isDelete = operations[0] === 'delete'
    const what = isDelete ? 'delete removes' : 'write has'
    const inParts = isDelete ? 'delete the records in parts' : 'write the records in parts'
    return `This ${what} ${events} records of ${collection}, and automation waits for them. ${most} Turn off the rules for them, or ${inParts}. ${ofOther}`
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

/**
 * The largest rule that the engine runs, as the bytes of memory that it takes in a job (`size` of the rule). It is above
 * the largest one that a save takes, so only a write past the server can make a larger one. That one goes off
 * (`too-large.ts`). A job has 16 MiB, and the end of the memory ends it, with nothing for a `catch`.
 *
 * It is the bound of a plan, because the runs of a larger rule can end as failures (`hasTooLargeActions`). The count of
 * these failures writes the large rule in the transaction of the event, and that stopped the rules of all other people.
 */
export const RULE_COST = MAX_PLAN_COST

/**
 * The plans and the names that one job of an event keeps until its transaction, in the same bytes. A next job goes on
 * after them. The check counts the next rule before its read. The longest texts of a record (`MAX_ROW_READ`) and what the
 * read itself uses for a time come on top, and all must fit in the 16 MiB of the job.
 */
export const PLANS_COST = 3 * 1024 * 1024

/** A record above this (`sizeOf`) can be what ends the evaluation of a rule. Then no failure is counted. */
export const LARGE_RECORD = 500_000

const MOST_ORG = 5_000

/**
 * What the delete of a user can do for the rules of the organization of this user. All offboard hooks of a delete have
 * 5 s together, and after that the delete fails with no reason. So `offboardRules` refuses more than this with a text.
 * The personal rules have no limit: `deleted-owner.ts` cleans them up in a job. The limit of the time is one for all parts
 * of core, in `offboard/deadline.ts`.
 *
 * Time, measured at `6fcd7676` in dry runs on an M4 Pro with other work on it: 5,000 rules went to a new owner in 1.0 to
 * 2.0 s, and 10,000 in 2.6 to 3.3 s. 20,000 took 3.7 s or failed at 5 s.
 *
 * Size: one transaction may change 256 MiB (`writes.maxChangeBytes`), with the old and the new bytes of each row. The
 * delete then fails with `write_too_large` and no word of the rules. `size` of a rule has two bytes for each character, and
 * a character of a text has three bytes in UTF-8 at most, so the rules at this limit have 60 MB. `offboard.test.ts` deletes
 * a user who owns them, with a quarter of this limit and of the 256 MiB. With the full limit, the hooks of the delete took
 * about 2 s on an M4 Pro.
 */
export const OFFBOARD_LIMITS = {
    /** The rules that need a write. */
    org: MOST_ORG,
    /** The sum of the field `size` of the rules that need a write. */
    size: 40_000_000,
    /** `own` is for the delete of the own account. */
    texts: {
        org: {
            own: `You own more than ${MOST_ORG} rules of the organization. First delete some of them in Settings → Rules → Organization, or ask an admin to do it.`,
            other: `This person owns more than ${MOST_ORG} rules of the organization. First delete some of them in Settings → Rules → Organization: each one shows who it runs as.`,
        },
        tooLarge: {
            own: 'Your rules of the organization are too many or too large to change at one time. First delete some of them in Settings → Rules → Organization, or ask an admin to do it. Rules with many actions or long texts help the most.',
            other: 'The rules of the organization that run as this person are too many or too large to change at one time. First delete some of them in Settings → Rules → Organization. Rules with many actions or long texts help the most.',
        },
    },
}
