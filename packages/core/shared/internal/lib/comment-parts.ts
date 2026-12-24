import {
    readMentionToken,
    serializeMentionToken,
    TOKEN_PATTERN,
} from '@tinycld/core/shared/internal/lib/mention-token'
import { cleanName } from '@tinycld/core/shared/internal/lib/person-name'

export interface Mention {
    userId: string
    /** The name at the time of the comment. */
    name: string | null
    /** The token as it is in the body. */
    raw: string
}

/** A piece of the body of a comment: plain text, or a mention. */
export interface CommentPart {
    text: string
    mention: Mention | null
    /** Where the piece starts in the body. */
    from: number
}

const TOKENS = new RegExp(TOKEN_PATTERN, 'g')

/** What a mention shows when nobody knows the name. */
export const NO_NAME = 'someone'

/** What a reader sees for a mention. */
export const mentionText = (name: string | null | undefined) => `@${cleanName(name) || NO_NAME}`

/** The same for an id that is no user. With no `@`, because anybody can put a name in such a token. */
export const unknownPersonText = (name: string | null) => cleanName(name) || NO_NAME

/** The body in its pieces. `text` of a mention is what a reader sees, with the name of the token. */
export function partsOf(body: string): CommentPart[] {
    const parts: CommentPart[] = []
    let end = 0
    const addText = (to: number) => {
        if (to > end) parts.push({ text: body.slice(end, to), mention: null, from: end })
    }
    for (const match of body.matchAll(TOKENS)) {
        addText(match.index)
        const { userId, name } = readMentionToken(match)
        parts.push({
            text: mentionText(name),
            mention: { userId, name, raw: match[0] },
            from: match.index,
        })
        end = match.index + match[0].length
    }
    addText(body.length)
    return parts
}

/**
 * The token of a mention, always with a name. Text before a token with no name could take it in: `[[@x|` and `[[@bo]]`
 * are together one token, and it names another person.
 */
export const tokenOf = ({ userId, name }: Pick<Mention, 'userId' | 'name'>) =>
    serializeMentionToken(userId, name?.trim() || NO_NAME)

/** The text that a reader sees, with the names of the tokens. */
export const shownText = (body: string) =>
    partsOf(body)
        .map(({ text }) => text)
        .join('')
