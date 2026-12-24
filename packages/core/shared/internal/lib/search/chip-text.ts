import { parseQuery } from '@tinycld/core/shared/internal/lib/search/parse-query'
import type { SearchRow } from '@tinycld/core/shared/lib/search/types'

/** The chips as the user types them: `gizmos: cogs: `. For the text after them, use `remainder` of `parseQuery`. */
export function chipsToText(chips: readonly string[]): string {
    return chips.map(name => `${name}: `).join('')
}

interface RawTextChange {
    last: string
    next: string
    names: readonly string[]
}

/**
 * The text after a change in a field that shows the chips as text. With only chips in it, a backspace takes the last one
 * away, as it does where the chips are labels. It compares the texts, because a native field changes its text after the
 * event of the key.
 */
export function rawTextAfter({ last, next, names }: RawTextChange): string {
    const { chips, remainder } = parseQuery(last, names)
    const isBackspace = last !== '' && next === last.slice(0, -1)
    if (!isBackspace || chips.length === 0 || remainder !== '') return next
    return chipsToText(chips.slice(0, -1))
}

type SelectHandler = (row: SearchRow) => void

/**
 * Opens `row` with the handler of its package. False when that package has no handler: its module can load after the
 * rows, or not at all. The search closes only after true, because a close with no open record looks like a success.
 */
export function runHandlerFor(row: SearchRow, handlers: Record<string, SelectHandler>): boolean {
    const handler = handlers[row.package]
    if (!handler) return false
    handler(row)
    return true
}

/**
 * The rows can come before the module of their package, so a user can pick a row that nothing can open yet. The queue
 * holds the last such pick and runs it when the handler comes, so Enter on a row always opens it.
 */
export function createPickQueue() {
    const handlers: Record<string, SelectHandler> = {}
    let held: SearchRow | null = null
    return {
        /** Opens the row now, or holds it until its package has a handler. Returns whether it opened. */
        pick(row: SearchRow): boolean {
            if (runHandlerFor(row, handlers)) {
                held = null
                return true
            }
            held = row
            return false
        },
        /** Adds the handler of a package, and opens the held row of that package. Returns whether a row opened. */
        register(name: string, handler: SelectHandler): boolean {
            handlers[name] = handler
            if (held?.package !== name) return false
            const row = held
            held = null
            handler(row)
            return true
        },
        /** Drops the held row, because the user goes on with another text. */
        forget(): void {
            held = null
        },
    }
}
