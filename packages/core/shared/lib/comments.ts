// The comments of a feature: see "Comments" in CONVERSION.md. The server code of a package can use this file too.

import {
    mentionText,
    partsOf,
    unknownPersonText,
} from '@tinycld/core/shared/internal/lib/comment-parts'
import { escapeMarkdown } from '@tinycld/core/shared/lib/markdown-escape'

/** The fields that the comment collection of each package has. A package adds its own, such as the place of the comment. */
export interface BaseCommentRow {
    id: string
    /** The first comment of the thread. Null for that comment itself. */
    parent_id: string | null
    /** Plain text or Markdown, as the package decides, with a token for each mention. */
    body: string
    /** Only of the first comment of a thread. */
    resolved_at: number | null
    /** Null for a visitor with no account. */
    author: string | null
    /** The name of the author at the time of the comment, for a visitor and for a page that cannot read `users`. */
    author_name: string | null
    created_at: number
}

export interface Thread<R extends BaseCommentRow = BaseCommentRow> {
    root: R
    /** The oldest is first. */
    replies: R[]
    resolvedAt: number | null
}

/** The rows in groups: the threads of a cell, of a paragraph, and so on. */
export function groupCommentsByKey<R>(
    rows: readonly R[],
    keyFn: (row: R) => string
): Map<string, R[]> {
    const groups = new Map<string, R[]>()
    for (const row of rows) {
        const key = keyFn(row)
        const group = groups.get(key)
        if (group) group.push(row)
        else groups.set(key, [row])
    }
    return groups
}

// Two comments can have the same time. Without the id, their order could change at each render
const byAge = (a: BaseCommentRow, b: BaseCommentRow) =>
    a.created_at - b.created_at || (a.id < b.id ? -1 : 1)

/** The threads, with the oldest first. A reply whose first comment is not in `rows` is left out. */
export function buildThreads<R extends BaseCommentRow>(rows: readonly R[]): Thread<R>[] {
    const replies = groupCommentsByKey(rows, ({ parent_id }) => parent_id ?? '')
    return (replies.get('') ?? []).sort(byAge).map(root => ({
        root,
        replies: (replies.get(root.id) ?? []).sort(byAge),
        resolvedAt: root.resolved_at,
    }))
}

/** For the mark on a cell or a paragraph. */
export function hasUnresolvedThreads(rows: readonly BaseCommentRow[] | undefined): boolean {
    return rows?.some(row => !row.parent_id && row.resolved_at === null) ?? false
}

export interface ParsedMention {
    userId: string
    /** The place of the token in the body. */
    range: { from: number; to: number }
}

/** The people whom a body mentions, each one time, at the first place. */
export function parseMentions(body: string): ParsedMention[] {
    const mentions = new Map<string, ParsedMention>()
    for (const { mention, from } of partsOf(body)) {
        if (mention === null || mentions.has(mention.userId)) continue
        const { userId, raw } = mention
        mentions.set(userId, { userId, range: { from, to: from + raw.length } })
    }
    return [...mentions.values()]
}

/**
 * A Markdown body with `@Name` for each token, for a Markdown renderer. `nameOf` gives the name of now, null for an id of
 * no user, and undefined when the caller does not know. A name shows as it is: it can have Markdown in it.
 */
export function mentionsAsMarkdown(
    body: string,
    nameOf: (userId: string) => string | null | undefined
): string {
    return partsOf(body)
        .map(({ text, mention }) => {
            if (mention === null) return text
            const name = nameOf(mention.userId)
            if (name === null) return escapeMarkdown(unknownPersonText(mention.name))
            return escapeMarkdown(mentionText(name || mention.name))
        })
        .join('')
}

/** The most people whom one comment mentions. */
export const MAX_MENTIONS = 40
const MAX_CHARACTERS = 4000
/** The most that a package can choose. */
export const MOST_CHARACTERS = 10_000
/** An id of a user has 26 characters. A longer one is text that somebody hides in a token. */
const MAX_ID = 32

/**
 * Why nobody can save this body, for the person who writes it. Null when it is right. The fields of the kit ask it, and
 * the server code of the package must ask it too: a text field of a schema has no maximum. A package with
 * `maxCharacters` in `bindComments` gives the same number here.
 */
export function commentProblem(body: string, maxCharacters = MAX_CHARACTERS): string | null {
    let length = 0
    for (const { text, mention } of partsOf(body)) {
        const isHiding = mention !== null && mention.userId.length > MAX_ID
        // `text` has the name without its extra spaces and marks, and they can be a long text too
        length += isHiding ? mention.raw.length : Math.max(text.length, mention?.name?.length ?? 0)
    }
    if (body.trim() === '') return 'Write a comment first.'
    if (length > maxCharacters) {
        // Not `toLocaleString`: the server and the client have different engines, and the text must be the same
        const limit = String(maxCharacters).replace(/\B(?=(\d{3})+$)/g, ',')
        return `A comment has at most ${limit} characters.`
    }
    if (parseMentions(body).length > MAX_MENTIONS) return tooManyMentions
    return null
}

export const tooManyMentions = `A comment can mention at most ${MAX_MENTIONS} people.`
