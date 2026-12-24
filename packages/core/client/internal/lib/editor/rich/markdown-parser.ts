/** Changes of the `marked` that `@tiptap/markdown` uses. No other part of the app uses this copy of it. */
import { MarkdownManager } from '@tiptap/markdown'

const { instance: marked } = new MarkdownManager()
const { prototype } = marked.Tokenizer

/** An escaped character, a code, or backticks that are no code. */
const ESCAPE_OR_CODE = /\\[\s\S]|(`+)(?!`)[\s\S]*?[^`]\1(?!`)|`+/g

/**
 * `marked` looks for the end of a marked text in a copy that hides the codes. It finds the wrong codes when one has a
 * backtick in it or a backslash at its end, and then it hides the marks between two codes.
 */
function hideCodes(source: string, hidden: string, links: RegExp): string {
    if (!source.includes('`')) return hidden
    return (
        source
            // A mark ends beside a punctuation in another way than beside a letter, so the length and the edges stay.
            .replace(ESCAPE_OR_CODE, part => '+'.repeat(part.length))
            .replace(links, part => `[${'a'.repeat(part.length - 2)}]`)
    )
}

marked.use({
    tokenizer: {
        // The library splits a list with tasks itself, and cuts its items. It leaves a list with no `items` to the
        // extension.
        list(source) {
            const list = prototype.list.call(this, source)
            return list && Object.assign(list, { items: [], ownItems: list.items })
        },
        emStrong(source, hidden, before) {
            const text = hideCodes(source, hidden, this.rules.inline.blockSkip)
            // `marked` takes `~` as a letter here. For CommonMark it is a punctuation.
            return prototype.emStrong.call(this, source, text.replaceAll('~', '+'), before)
        },
        del(source, hidden, before) {
            const text = hideCodes(source, hidden, this.rules.inline.blockSkip)
            return prototype.del.call(this, source, text, before)
        },
    },
})
