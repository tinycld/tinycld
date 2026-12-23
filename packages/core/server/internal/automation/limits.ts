// How much the rules send out of the server in one hour. To change a limit, change its number here: its text and the
// tests follow.

import type { Budget } from '@tinycld/core/server/internal/automation/budget'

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
