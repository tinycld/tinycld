// The text of a comment while somebody writes it. The field shows `@Name`, and its value is the body with the tokens.
//
// Each function takes the body and places in the shown text. The body alone says which `@Name` is a mention.

import {
    type CommentPart,
    partsOf,
    shownText,
    tokenOf,
} from '@tinycld/core/shared/internal/lib/comment-parts'

export { shownText as shownTextOf } from '@tinycld/core/shared/internal/lib/comment-parts'

export interface MentionSuggestion {
    userId: string
    displayName: string
    /** Tells two people with the same name apart. */
    secondary?: string
}

export interface Selection {
    start: number
    end: number
}

/** The body and the caret after a change. */
export interface Change {
    body: string
    caret: number
}

interface PlacedPart extends CommentPart {
    /** The place in the shown text. */
    start: number
    end: number
}

function placedParts(body: string): PlacedPart[] {
    let end = 0
    return partsOf(body).map(part => {
        const start = end
        end += part.text.length
        return { ...part, start, end }
    })
}

/**
 * Text with no token in it. The name of a token can have the characters of another token, so one pass is not enough. The
 * end is sure: a pass takes the two `[` of each token away, and it makes a new `[` only from a `%`. So the text has fewer
 * of these two characters after each pass.
 */
function withoutTokens(text: string): string {
    let clean = text
    while (partsOf(clean).some(({ mention }) => mention !== null)) clean = shownText(clean)
    return clean
}

/** The body of the pieces. A token in plain text is a text that somebody typed or pasted, and it must not address anybody. */
function bodyOf(parts: readonly Pick<CommentPart, 'text' | 'mention'>[]): string {
    let body = ''
    let plain = ''
    const addPlain = () => {
        body += withoutTokens(plain)
        plain = ''
    }
    for (const { text, mention } of parts) {
        if (mention === null) {
            plain += text
            continue
        }
        addPlain()
        body += tokenOf(mention)
    }
    addPlain()
    return body
}

/** The pieces between two places. Of a mention that is only partly there, only its text stays. */
function between(parts: readonly PlacedPart[], from: number, to: number) {
    return parts
        .filter(({ start, end }) => start < to && end > from)
        .map(part => {
            if (from <= part.start && part.end <= to) return part
            const text = part.text.slice(Math.max(0, from - part.start), to - part.start)
            return { text, mention: null }
        })
}

const plainText = (text: string) => ({ text, mention: null })

/** The range of `before` that a change replaced, and the new text in it. */
function changedRange(before: string, after: string, selection: Selection) {
    // A character can be the same as the one before it. The change is not after the start of the selection
    const most = Math.min(selection.start, before.length, after.length)
    let from = 0
    while (from < most && before[from] === after[from]) from += 1
    const mostAfter = Math.min(before.length, after.length) - from
    let same = 0
    while (same < mostAfter && before.at(-1 - same) === after.at(-1 - same)) same += 1
    return { from, to: before.length - same, inserted: after.slice(from, after.length - same) }
}

/**
 * The body after the field changed its text to `next`. `selection` is the one before the change. A delete in a mention
 * takes the whole mention away. Text that somebody types in a mention makes it plain text.
 */
export function changeBody(body: string, selection: Selection, next: string): Change {
    const parts = placedParts(body)
    const length = parts.at(-1)?.end ?? 0
    let { from, to, inserted } = changedRange(shownText(body), next, selection)
    if (inserted === '') {
        const touched = parts.filter(
            ({ mention, start, end }) => mention !== null && start < to && end > from
        )
        from = Math.min(from, ...touched.map(({ start }) => start))
        to = Math.max(to, ...touched.map(({ end }) => end))
    }
    const before = [...between(parts, 0, from), plainText(inserted)]
    const changed = bodyOf([...before, ...between(parts, to, length)])
    // A new token can become a shorter text
    const caret = Math.min(shownText(bodyOf(before)).length, shownText(changed).length)
    return { body: changed, caret }
}

export interface Trigger {
    /** The place of `@`. */
    from: number
    /** The caret. */
    to: number
    query: string
}

// Not after a letter: that is an email address
const TRIGGER = /(?:^|[\s([{"'])@([^\s@]*)$/

/** The search that the user types after `@`, or null. */
export function findTrigger(body: string, caret: number): Trigger | null {
    const text = shownText(body)
    if (caret > text.length) return null
    const match = TRIGGER.exec(text.slice(0, caret))
    if (match === null) return null
    const query = match[1]
    const from = caret - query.length - 1
    const isInMention = placedParts(body).some(
        ({ mention, start, end }) => mention !== null && start <= from && from < end
    )
    return isInMention ? null : { from, to: caret, query }
}

/** Puts a mention in the place of the search. */
export function insertMention(
    body: string,
    { from, to }: Trigger,
    { userId, displayName }: MentionSuggestion
): Change {
    const parts = placedParts(body)
    const text = shownText(body)
    const token = { userId, name: displayName, raw: '' }
    const mention = { text: shownText(tokenOf(token)), mention: token }
    const space = /^\s/.test(text.slice(to)) ? '' : ' '
    return {
        body: bodyOf([
            ...between(parts, 0, from),
            mention,
            plainText(space),
            ...between(parts, to, text.length),
        ]),
        caret: from + mention.text.length + 1,
    }
}
