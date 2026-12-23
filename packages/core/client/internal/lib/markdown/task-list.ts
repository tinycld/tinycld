import { Tokenizer, type Tokens } from 'marked'

// The last character asks for the form of a letter: iOS has a colored picture for the first one
export const DONE = '☑\uFE0E'
export const NOT_DONE = '☐\uFE0E'

const withoutBox = (token: { type: string }) => token.type !== 'checkbox'

/**
 * Gives the box of a task in a list to the renderer. The parser of `react-native-marked` drops the token of `marked` for
 * it, and the renderer has no function for it. So it goes as an escape, which has a function of its own: an escape of a
 * person is always one ASCII character, and never one of these two marks.
 */
export class TaskTokenizer extends Tokenizer {
    override list(src: string): Tokens.List | undefined {
        const list = super.list(src)
        for (const item of list?.items ?? []) {
            if (!item.task) continue
            const text = item.checked ? DONE : NOT_DONE
            // In a list with empty lines, the box is in the paragraph
            const [first] = item.tokens
            if (first?.type === 'paragraph') removeBox(first.tokens)
            item.tokens = [{ type: 'escape', raw: text, text }, ...item.tokens.filter(withoutBox)]
        }
        return list
    }
}

// In place: `marked` keeps this list, and fills it later
function removeBox(tokens: { type: string }[] = []): void {
    if (tokens[0]?.type === 'checkbox') tokens.shift()
}
