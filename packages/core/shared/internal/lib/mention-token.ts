/** The wire format of a mention: `[[@<userId>|<name>]]`. See `mention-node.ts` of the editor for the reason of each half. */

/**
 * Matches the token in Markdown that the editor reads.
 *
 * The name half is OPTIONAL, so the bare `[[@id]]` parses too.
 *
 * The name does not contain `]` or `|`, which keeps the token unambiguous; the
 * writer percent-encodes them (see escapeMentionName).
 *
 * Accepts the backslash-escaped spelling too: `[` is syntax in Markdown, so a
 * token that was a text can come as `\[\[@id\]\]` — matching only the bare form
 * would leave such a token as visible text. One backslash before the bare form
 * is a character of the text.
 */
export const TOKEN_PATTERN = /(?:\[\[|\\\[\\\[)@([A-Za-z0-9_-]+)(?:\|([^\]|\\]*))?(?:\]\]|\\\]\\\])/

/** The attributes a mention node carries. */
export interface MentionAttrs {
    userId: string
    name: string | null
}

/** The attributes from a match of TOKEN_PATTERN. */
export function readMentionToken(match: RegExpMatchArray): MentionAttrs {
    return { userId: match[1], name: unescapeMentionName(match[2]) }
}

/**
 * Build the stored token for a mention.
 *
 * The name rides along so the mention stays readable when the roster cannot
 * name the id. It is omitted entirely when unknown: `[[@id]]`.
 */
export function serializeMentionToken(userId: string, name?: string): string {
    const trimmed = name?.trim()
    if (!trimmed) return `[[@${userId}]]`
    return `[[@${userId}|${escapeMentionName(trimmed)}]]`
}

/**
 * The characters with a meaning in the token or in Markdown. With one of them, a
 * parser can cut the token into pieces, and then it is no mention.
 */
const NAME_SYNTAX = /[\p{Cc}"#$%&*+/:;<=>?@[\\\]^_`{|}~]/gu

/** Only ASCII, as `unescapeMentionName` reads it. The control characters after it have no meaning in Markdown. */
function percentEncode(character: string): string {
    const code = character.charCodeAt(0)
    return code > 0x7f ? character : `%${code.toString(16).toUpperCase().padStart(2, '0')}`
}

/**
 * PERCENT-encoded, not backslash-escaped, which is the obvious choice and does
 * not survive: Markdown owns the backslash, so the parser strips it before the
 * token is ever matched — `a\]b` arrives as `a]b`, the bracket then closes the
 * token, and the rest of the name spills into the document as visible text.
 * Percent-encoding passes through Markdown untouched.
 *
 * `%` itself is encoded, so decoding cannot turn a literal `%5D` a user typed
 * into a bracket. A parser makes a link of `www.`, so its period is encoded.
 */
function escapeMentionName(name: string): string {
    return name.replace(NAME_SYNTAX, percentEncode).replace(/(www)\./gi, '$1%2E')
}

function unescapeMentionName(raw: string | undefined): string | null {
    if (!raw) return null
    return raw.replace(/%([0-7][\dA-F])/gi, (_match, code: string) =>
        String.fromCharCode(Number.parseInt(code, 16))
    )
}
