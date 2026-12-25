import { Lexer, Tokenizer } from 'marked'
import { count, createMeter, isStopped } from './parse-meter'

// `parse-cost.test.ts` has the texts that set the limits. The editor has its own: `markdown-fallback.ts`.
const LIMITS = { maxWork: 50_000_000, maxDepth: 20, cell: 1000 }
const MAX_REPEATS = 2000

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

/**
 * True for a text that would stop the app while `react-native-marked` parses it. A short text of another person can do
 * that. It looks at the work and not at the length: a long normal text is not too much.
 */
export function costsTooMuch(body: string): boolean {
    // As the lexer does it
    const text = body.replace(/\r\n|\r/g, '\n')
    if (text.match(MARKS)?.some(mark => mark.length >= LONG_MARK)) return true
    if (REPEATS.some(repeat => count(text, repeat) > MAX_REPEATS)) return true
    const meter = createMeter(Tokenizer, LIMITS)
    return isStopped(() => meter.draw(Lexer.lex(text, { gfm: true, tokenizer: meter })))
}
