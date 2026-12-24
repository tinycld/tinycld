// The most that the row of a run has. Each step reads the row, and the jobs of each day write to it: a row that does not
// fit in the memory of a job stops them, with no error that code can catch.

import { MAX_PLAN_COST, memoryCost } from '@tinycld/core/server/internal/automation/memory-cost'
import type { ActionResult, Rule, RunPlan } from '@tinycld/core/server/internal/automation/runs'
import { fitText } from '@tinycld/core/server/internal/notify/fit-text'

const TEXT_LENGTH = 500
const MAX_SUMMARY_BYTES = 8 * 1024
const MAX_ITEMS = 50
const MAX_MESSAGES_LENGTH = 64 * 1024
const CUT = '…'

const bytesOf = (text: string) => new TextEncoder().encode(text).length

/** A character has at most four bytes, so only the characters count. */
const cutTo = (text: string, characters: number) =>
    text.length <= characters ? text : fitText(text, { characters, bytes: characters * 4 })

function shortValue(value: unknown, characters: number): unknown {
    if (typeof value === 'string') return cutTo(value, characters)
    if (!Array.isArray(value)) return value
    const most = Math.min(MAX_ITEMS, characters)
    const items = value.slice(0, most).map(item => shortValue(item, characters))
    return value.length > most ? [...items, CUT] : items
}

/** The values for the history. A text and a list that lose their end have `…` there. */
export function shortSummary(values: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const shortTo = (characters: number) =>
        Object.fromEntries(
            Object.entries(values).map(([key, value]) => [key, shortValue(value, characters)])
        )
    let characters = TEXT_LENGTH
    let short = shortTo(characters)
    while (characters > 1 && bytesOf(JSON.stringify(short)) > MAX_SUMMARY_BYTES) {
        characters = Math.floor(characters / 2)
        short = shortTo(characters)
    }
    return short
}

/**
 * The result with a message that has room beside those of `before`. Each action keeps its result, because their number
 * says which action is next. The plan has a limit, so their number has one too.
 */
export function boundedResult(
    before: readonly ActionResult[],
    { message, ...result }: ActionResult
): ActionResult {
    if (message === undefined) return result
    const used = before.reduce((sum, { message: text = '' }) => sum + text.length, 0)
    const room = Math.max(1, Math.min(TEXT_LENGTH, MAX_MESSAGES_LENGTH - used))
    return { ...result, message: cutTo(message, room) }
}

/** The plan is what the actions do, so it is never cut: a run with a plan that is too large ends with an error. */
export const isTooLarge = (plan: RunPlan) => memoryCost(plan) > MAX_PLAN_COST

/** For the actions as they are stored, before the copies that a plan needs: many of them fill the memory with these. */
export const hasTooLargeActions = ({ actions }: Pick<Rule, 'actions'>) =>
    memoryCost(actions) > MAX_PLAN_COST
