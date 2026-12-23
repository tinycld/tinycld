import { DONE, NOT_DONE, TaskTokenizer } from '@tinycld/core/client/internal/lib/markdown/task-list'
import { Lexer, type Token, type Tokens } from 'marked'
import { expect, it } from 'vitest'

function itemsOf(body: string): Token[][] {
    const [list] = Lexer.lex(body, { gfm: true, tokenizer: new TaskTokenizer() })
    return (list as Tokens.List).items.map(item => item.tokens)
}
const mark = (text: string) => expect.objectContaining({ type: 'escape', text })

it('puts the mark of a task before its text', () => {
    const [open, done, plain] = itemsOf('- [ ] One *a*\n- [x] Two\n- Three')
    expect(open).toEqual([
        mark(NOT_DONE),
        expect.objectContaining({ type: 'text', text: 'One *a*' }),
    ])
    expect(done?.[0]).toEqual(mark(DONE))
    expect(plain).toEqual([expect.objectContaining({ type: 'text', text: 'Three' })])
})

it('does the same in a list with empty lines, and in a nested list', () => {
    const [loose] = itemsOf('- [x] One\n\n- Two')
    expect(loose?.map(token => token.type)).toEqual(['escape', 'paragraph'])
    expect((loose?.[1] as Tokens.Paragraph).tokens).toEqual([
        expect.objectContaining({ type: 'text', text: 'One' }),
    ])
    const [outer] = itemsOf('- One\n  - [ ] Two')
    const inner = outer?.find(token => token.type === 'list') as Tokens.List
    expect(inner.items[0]?.tokens[0]).toEqual(mark(NOT_DONE))
})

it('is never the text of an escape that a person writes', () => {
    const [paragraph] = Lexer.lex(`\\* \\${DONE}`, { gfm: true, tokenizer: new TaskTokenizer() })
    expect((paragraph as Tokens.Paragraph).tokens).not.toContainEqual(mark(DONE))
})
