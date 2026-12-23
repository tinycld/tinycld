import { Lexer, type Token, Tokenizer, type Tokens } from 'marked'

// One unit is about one nanosecond of `marked` on a fast computer. `parse-cost.test.ts` has the texts that set the limits.
const MAX_WORK = 50_000_000
const MAX_DEPTH = 20
const MAX_REPEATS = 2000
// The work for one character that the parser reads and then reads again
const EMPHASIS = 30
const TABLE = 16
const BLOCK_AGAIN = 6
const LINK = 4
const WORD_OR_LINE = 3
const TAG_OR_CODE = 1
const ADDRESS_READS = 4
const MAIL = 6
// The work for one cell of a table. A short row gets empty cells up to the width of the header, and the app draws them.
const CELL = 1000
// `react-native-marked` copies the list of the parts of a paragraph for each part
const PART = 3

const OPEN_EMPHASIS = /^(?:\*+[^\s*]|_+[^\s_])/
const OPEN_DELETED = /^~~?[^\s~]/
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u
// The text of a link, as `marked` reads it: brackets to two levels, and code with brackets
const LINK_TEXT =
    /^!?\[((?:\[(?:\[(?:\\[\s\S]|[^[\]\\])*\]|\\[\s\S]|[^[\]\\])*\]|\\[\s\S]|`+(?!`)[^`]*?`+(?!`)|``+(?=\])|[^[\]\\`])*?)\]/
const OPEN_TAG = /^<[!?]/
const WEB_ADDRESS = /^(?:https?:\/\/|ftp:\/\/|www\.)[a-z0-9-][^\s<]*/i
const MAIL_ADDRESS = /^[\w.+-]+@[\w.-]*/
const REFERENCE = /&[a-z0-9]+;/gi
const ADDRESS_END = /[?!.,:;*_'"~)&]/
// An empty line, or the start of another block
const BLOCK_END = /\n(?:[ \t]*\n| {0,3}(?:#{1,6}\s|>|[-*+] |\d{1,9}[.)] |```|~~~))/
const TABLE_START = /^.*\n {0,3}[|:-][-| :]*(?:\n|$)/
const MAIL_NAME = /^[\s\S][\w.!#$%&'*+/=?`{|}~-]*/

// `marked` reads all the others of these for each one, in a place that a tokenizer does not see
const REPEATS = [
    // The box of a task
    /\[[ xX]\] /g,
    // A line with no `>` between two lines of a quote
    /\n(?! {0,3}>)[^\n]+(?=\n {0,3}>)/g,
    // An escaped bracket
    /\\\[/g,
]
const MARKS = /\*+|_+|~+/g
// One mark of so many characters is more than the parser can read in one step
const LONG_MARK = 1000

class TooMuch extends Error {}

const count = (text: string, part: RegExp): number => text.match(part)?.length ?? 0

const blockLength = (src: string): number => {
    const end = src.search(BLOCK_END)
    return end === -1 ? src.length : end
}

/**
 * Counts the work of the parser, and stops it when there is too much. For each mark with no end, `marked` reads the rest
 * of the block, so its time grows with the number of open marks multiplied by the length of the block. It also calls
 * itself for each level of a list, of a quote and of a mark in a mark, with no limit.
 */
class Meter extends Tokenizer {
    private work = 0
    private depth = 0
    private step = ''

    private spend(work: number): void {
        this.work += work
        if (this.work > MAX_WORK) throw new TooMuch()
    }

    private nest<T>(read: () => T): T {
        this.depth++
        if (this.depth > MAX_DEPTH) throw new TooMuch()
        const token = read()
        this.depth--
        return token
    }

    // The first question for each block. A list or a quote with another text is one that `marked` reads again, because a
    // line after it can be a part of it.
    override space(src: string): Tokens.Space | undefined {
        this.step = src
        return super.space(src)
    }

    private nestBlock<T>(src: string, read: () => T): T {
        if (src !== this.step) this.spend(src.length * BLOCK_AGAIN)
        return this.nest(read)
    }

    override blockquote(src: string): Tokens.Blockquote | undefined {
        return this.nestBlock(src, () => super.blockquote(src))
    }

    override list(src: string): Tokens.List | undefined {
        return this.nestBlock(src, () => super.list(src))
    }

    override table(src: string): Tokens.Table | undefined {
        const start = TABLE_START.exec(src)?.[0]
        if (start) {
            const columns = count(start.slice(start.indexOf('\n')), /\|/g)
            this.spend(columns * count(src.slice(0, blockLength(src)), /\n/g) * CELL)
        }
        const token = super.table(src)
        // It read all the rows, and then found that the header has another number of cells
        if (!token && start) this.spend(blockLength(src) * TABLE)
        return token
    }

    // It reads the rest of the block, to look for the line below a heading. In a list it does so for each line.
    override lheading(src: string): Tokens.Heading | undefined {
        const token = super.lheading(src)
        if (!token) this.spend(blockLength(src) * WORD_OR_LINE)
        return token
    }

    private nestEmphasis<T extends Tokens.Generic | undefined>(
        open: RegExp,
        src: string,
        read: () => T
    ): T {
        if (!open.test(src)) return read()
        // In another mark, before the parser goes deeper: each level reads the text again
        if (this.depth > 0) this.spend(src.length * EMPHASIS)
        const token = this.nest(read)
        this.spend((token?.raw ?? src).length * EMPHASIS)
        return token
    }

    override emStrong(src: string, maskedSrc: string, prevChar = '') {
        // `marked` returns at once for the `_` in `snake_case`
        if (src.startsWith('_') && LETTER_OR_DIGIT.test(prevChar))
            return super.emStrong(src, maskedSrc, prevChar)
        return this.nestEmphasis(OPEN_EMPHASIS, src, () => super.emStrong(src, maskedSrc, prevChar))
    }

    override del(src: string, maskedSrc: string, prevChar?: string): Tokens.Del | undefined {
        return this.nestEmphasis(OPEN_DELETED, src, () => super.del(src, maskedSrc, prevChar))
    }

    override link(src: string): Tokens.Link | Tokens.Image | undefined {
        const label = LINK_TEXT.exec(src)
        const text = label?.[1] ?? ''
        // In a text with a tag, it looks for the end of each code mark and of each tag, here and in `reflink`
        if (text.includes('<')) {
            this.spend(count(text, /`/g) * text.length * TAG_OR_CODE)
            this.spend(count(text, /<[!?]/g) * src.length * TAG_OR_CODE)
        }
        const token = this.nest(() => super.link(src))
        if (!token && label && src[label[0].length] === '(') this.spend(src.length * LINK)
        return token
    }

    // It takes the marks at the end of an address away one at a time, and reads the address again for each
    override url(src: string): Tokens.Link | undefined {
        const address = WEB_ADDRESS.exec(src)?.[0].replace(REFERENCE, ';')
        if (address) {
            let end = address.length
            while (ADDRESS_END.test(address.charAt(end - 1))) end--
            // An address can also stop at a `(`, and the rest of the word is then read again
            this.spend((address.length - end + ADDRESS_READS) * address.length)
        }
        // For each part of a name with `_`, it reads the domain again
        this.spend((MAIL_ADDRESS.exec(src)?.[0].length ?? 0) * MAIL)
        return super.url(src)
    }

    override codespan(src: string): Tokens.Codespan | undefined {
        const token = super.codespan(src)
        if (!token && src.startsWith('`')) this.spend(src.length * TAG_OR_CODE)
        return token
    }

    override tag(src: string): Tokens.Tag | undefined {
        const token = super.tag(src)
        if (!token && OPEN_TAG.test(src)) this.spend(src.length * TAG_OR_CODE)
        return token
    }

    // At each step it looks for the `@` of a mail address, to the end of the word
    override inlineText(src: string): Tokens.Text | undefined {
        this.spend((MAIL_NAME.exec(src)?.[0].length ?? 0) * WORD_OR_LINE)
        return super.inlineText(src)
    }

    /** The work of `react-native-marked` with the tokens. The parts of a paragraph are there only after the lexer. */
    draw(tokens: Token[]): void {
        for (const token of tokens) {
            if (token.type === 'paragraph' || token.type === 'text')
                this.spend((token.tokens?.length ?? 0) ** 2 * PART)
            else if (token.type === 'blockquote') this.draw(token.tokens ?? [])
            else if (token.type === 'list')
                this.draw(token.items.flatMap((item: Tokens.ListItem) => item.tokens))
        }
    }
}

/**
 * True for a text that would stop the app while `react-native-marked` parses it. A short text of another person can do
 * that. It looks at the work and not at the length: a long normal text is not too much.
 */
export function costsTooMuch(body: string): boolean {
    // As the lexer does it
    const text = body.replace(/\r\n|\r/g, '\n')
    if (text.match(MARKS)?.some(mark => mark.length >= LONG_MARK)) return true
    if (REPEATS.some(repeat => count(text, repeat) > MAX_REPEATS)) return true
    const meter = new Meter()
    try {
        meter.draw(Lexer.lex(text, { gfm: true, tokenizer: meter }))
        return false
    } catch (error) {
        if (error instanceof TooMuch) return true
        throw error
    }
}
