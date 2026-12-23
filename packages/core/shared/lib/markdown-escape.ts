/**
 * Escape text that is about to be spliced into markdown SOURCE.
 *
 * The case this exists for: a mention renders as `@<display name>` inserted
 * into a comment body before the markdown parser runs. Display names are
 * user-controlled, so an unescaped name is an injection into someone else's document. A name of
 * `[click](javascript:alert(1))` becomes a real link node, and
 * `![x](https://evil.test/p.png)` becomes an image the reader's client fetches
 * with no interaction at all.
 *
 * It lives here rather than in any one package so a second package rendering
 * mention tokens inherits it.
 *
 * Escapes the CommonMark punctuation run wholesale rather than trying to spot
 * dangerous constructs. A backslash escape is valid before any ASCII
 * punctuation, and enumerating "just the harmful ones" is how the next
 * construct gets missed — `[` and `(` alone would still leave `!` free to pair
 * with an already-escaped bracket in a later edit.
 *
 * The colon is for bare addresses: the renderer links `https://…` from the text
 * even when its dots are escaped, and `https\://…` is not a scheme.
 */
const MARKDOWN_PUNCTUATION = /[\\`*_{}[\]()#+\-.!<>|~:]/g

export function escapeMarkdown(value: string): string {
    return value.replace(MARKDOWN_PUNCTUATION, '\\$&')
}
