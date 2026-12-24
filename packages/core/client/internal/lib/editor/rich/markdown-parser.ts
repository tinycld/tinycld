/** The `marked` of one editor, with corrections. The copy of `@tiptap/markdown` itself does not change. */
import { MarkdownManager } from '@tiptap/markdown'

export const { instance: library } = new MarkdownManager()
const { prototype } = library.Tokenizer

type Marked = typeof library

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

/**
 * The part of the source that a quote is. `marked` can add a line break to the raw text of a quote with two lists, and it
 * then drops the first character after the quote.
 */
function startOf(source: string, raw: string): string {
    if (source.startsWith(raw)) return raw
    let end = 0
    for (const character of raw.split('')) {
        if (source[end] === character) end++
    }
    return source.slice(0, end)
}

/** For each text: the names of the definitions that a link or an image uses. The key is the list of all of them. */
const USED_NAMES = new WeakMap<object, Set<string>>()

function noteUsed(definitions: object, name: string) {
    const names = USED_NAMES.get(definitions) ?? new Set()
    USED_NAMES.set(definitions, names.add(name))
}

/**
 * Each editor has its own: the library adds the tokenizers of each editor to the `marked` that it gets, and removes
 * none. No class for a new one can be reached, so this one keeps its settings apart, and lends them to the library for
 * each change.
 */
export function createMarked(): Marked {
    const own = Object.assign(library.bind(null), library, { defaults: library.getDefaults() })

    function change(apply: () => void) {
        const shared = library.defaults
        library.setOptions(own.defaults)
        try {
            apply()
            own.defaults = library.defaults
        } finally {
            library.setOptions(shared)
        }
        return own
    }
    own.use = (...added) => change(() => library.use(...added))
    own.setOptions = options => change(() => library.setOptions(options))
    own.lexer = (source, options = own.defaults) => library.lexer(source, options)
    let dropped = 0

    own.use({
        tokenizer: {
            // The library splits a list with tasks itself, and cuts its items. It leaves a list with no `items` to the
            // extension.
            list(source) {
                const list = prototype.list.call(this, source)
                return list && Object.assign(list, { items: [], ownItems: list.items })
            },
            blockquote(source) {
                const quote = prototype.blockquote.call(this, source)
                return quote && Object.assign(quote, { raw: startOf(source, quote.raw) })
            },
            /** `isUsed`: for `UnusedDefinition`. It is known only after the whole text is read. */
            def(source) {
                const definition = prototype.def.call(this, source)
                if (!definition) return undefined
                const { tag, href, title } = definition
                const { links } = this.lexer.tokens
                const isUsed = () =>
                    (USED_NAMES.get(links)?.has(tag) ?? false) &&
                    links[tag].href === href &&
                    links[tag].title === title
                // `marked` drops the second one of a name, so it gets a name that no link can have.
                const name = links[tag] ? `${tag}\n${++dropped}` : tag
                // In a list item, `marked` adds it to the text before it, and its line break would be an empty line there.
                const raw = definition.raw.replace(/\n+$/, '')
                return Object.assign(definition, { raw, tag: name, isUsed })
            },
            reflink(source, links) {
                const noted = new Proxy(links, {
                    get(target, name: string) {
                        if (target[name]) noteUsed(target, name)
                        return target[name]
                    },
                })
                return prototype.reflink.call(this, source, noted)
            },
            // `marked` asks at each step, and the copy costs time.
            emStrong(source, hidden, before) {
                if (!/^[*_]/.test(source)) return undefined
                const text = hideCodes(source, hidden, this.rules.inline.blockSkip)
                // `marked` takes `~` as a letter here. For CommonMark it is a punctuation.
                return prototype.emStrong.call(this, source, text.replaceAll('~', '+'), before)
            },
            del(source, hidden, before) {
                if (!source.startsWith('~')) return undefined
                const text = hideCodes(source, hidden, this.rules.inline.blockSkip)
                return prototype.del.call(this, source, text, before)
            },
        },
    })
    return own
}
