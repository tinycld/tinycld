import { readFileSync } from 'node:fs'
import { costsTooMuch } from '@tinycld/core/client/internal/lib/markdown/parse-cost'
import { describe, expect, it } from 'vitest'

const SIZE = 60_000
const fill = (unit: string, size = SIZE) => unit.repeat(Math.ceil(size / unit.length))
const nested = (depth: number, line: (level: number) => string) =>
    Array.from({ length: depth }, (_, level) => line(level)).join('\n')
const lines = (line: (n: number) => string) =>
    Array.from({ length: 1000 }, (_, n) => line(n)).join('\n')

describe('a text that a person writes', () => {
    const section = (n: number) => `## Section ${n}

This is **bold**, *italic*, ~~deleted~~ and \`code\`, with a [link](https://example.com/${n}) and 5 * 3 = 15. The name
is snake_case_${n}, the file is \`a*b\`, and one star is *open. Write to sales@example.com, or see www.example.com.

- One **item** with a [link](/a/shop/${n})
  - A nested item, _with_ emphasis
    1. A third level
- [ ] A task
- [x] A *task* that is done

| Name | Role |
|---|---|
| **Alice** | Owner of *all* |
| Bob_${n} | Guest \\| reader |

\`\`\`c
char **names[${n}]; if (a < b) *p = names[0];
\`\`\`

> A quote
> > and an answer with **weight**

`
    const sections = (size: number) => {
        let text = ''
        for (let n = 1; text.length < size; n++) text += section(n)
        return text
    }

    it('stays Markdown when it is long', () => {
        expect(costsTooMuch(sections(200_000))).toBe(false)
    })

    it.each([
        ['a paragraph with much emphasis', fill('some *words* and **more** of _them_ ', 20_000)],
        ['a list', fill('- An item with **weight** and a [link](/a/shop)\n', 200_000)],
        ['a table', `| A | B |\n|---|---|\n${fill('| **a** | some text of _b_ |\n', 200_000)}`],
        ['a block of code', `\`\`\`\n${fill('for (*p = a; *p < b_; p++) [x\n', 200_000)}\`\`\``],
        ['a list of tasks', fill('- [ ] A task to do\n', 20_000)],
        ['lists in lists', nested(12, level => `${'  '.repeat(level)}- a`)],
        ['answers to answers', nested(12, level => `${'> '.repeat(level + 1)}a`)],
        ['no empty line', fill('## A\nSome text\n- One\n- Two\n~~~\ncode\n~~~\n', 200_000)],
        ['headings with a line below', fill('A title\n===\n', 60_000)],
        [
            'lines of a log',
            lines(
                n => `2026-12-23 11:0${n % 10} user_account_id=${n} org_id=7 [info] job_done in 5ms`
            ),
        ],
        ['lines of an .env file', lines(n => `MY_APP_KEY_${n}="value_${n}" # used_by the_app`)],
        [
            'lines of SQL',
            lines(n => `SELECT user_id, created_at FROM app_users_${n} WHERE org_id = ${n};`),
        ],
        ['paths of files', lines(n => `/srv/my_app/pb_data/user_files/report_${n}_final.pdf`)],
        [
            'long web addresses',
            lines(n => `https://example.com/a?x=${n}&y_z=(1);${'a%20b.'.repeat(30)}`),
        ],
        [
            'a wide table',
            `${fill('| a ', 80)}|\n${fill('|---', 80)}|\n${fill('| a | b |\n', 5000)}`,
        ],
        ['nothing', ''],
    ])('stays Markdown: %s', (_, body) => {
        expect(costsTooMuch(body)).toBe(false)
    })
})

// Another version of `marked` can need more time for a text that this one finds cheap
it.each(['marked', '@jsamr/counter-style'])('uses the %s of react-native-marked', name => {
    const dependenciesOf = (file: string): Record<string, string> =>
        JSON.parse(readFileSync(file, 'utf8')).dependencies
    const theirs = dependenciesOf('node_modules/react-native-marked/package.json')[name]
    expect(theirs).toBeDefined()
    expect(dependenciesOf('package.json')[name]).toBe(theirs)
})

describe('a text that would stop the app', () => {
    it.each([
        '*a ',
        '_a ',
        '**a ',
        '***a ',
        '~~a ',
        '~a ',
        '*a _b ',
        '*(a ',
        '**a* ',
        '*a_ ',
        'a*b',
        '*😀 ',
        '![a](',
        '[a](',
        'a_-',
    ])('has open marks: %j', unit => {
        expect(costsTooMuch(fill(unit))).toBe(true)
    })

    it('has open marks in many blocks, and none of them is long', () => {
        expect(costsTooMuch(fill(`${fill('*a ', 3000)}\n\n`, 300_000))).toBe(true)
    })

    it.each([
        ['emphasis', `${'*a '.repeat(500)}${'a* '.repeat(500)}`],
        ['quotes on one line', '>'.repeat(5000)],
        ['lists on one line', `${'- '.repeat(5000)}a`],
        ['quotes and lists', `${'> - '.repeat(5000)}a`],
        ['lists', nested(200, level => `${'  '.repeat(level)}- a`)],
        ['quotes', nested(200, level => `${'>'.repeat(level + 1)}a`)],
    ])('is too deep: %s', (_, body) => {
        expect(costsTooMuch(body)).toBe(true)
    })

    it.each([
        ['lines of one item', `- a\n${fill('b\n')}`],
        ['indented lines of one item', `- a\n${fill('  b\n')}`],
        ['lines between quotes', fill('> - a\nb\n')],
        ['tables that are none', fill('|a|\n|-|-|\n')],
        ['lines below items', fill('+ ]$\n---')],
        ['escaped brackets', fill('\\[- ')],
        ['code marks with no end', fill('\\``- http://', 200_000)],
        ['characters in one mark', `b ${fill('_')}`],
        ['references at the end of an address', `http://a.b${fill('&a;')}`],
        ['brackets at the end of an address', `www.a${fill(')')}`],
        ['points at the end of an address', `www.a${fill('.')}`],
        ['addresses in one word', fill('www.a(')],
        ['names before a mail address', `${fill('a_', 3000)}@b.${fill('c', 200_000)}_`],
        ['links in brackets with an open title', fill('[[a]](b (c ')],
        ['open tags in the text of a link', `[${fill('<!-- ')}](a)`],
        ['open code marks in the text of a link', `[<${fill('``a ```b ````c ')}](a)`],
        [
            'cells in a small text',
            `${fill('|a', 4000)}\n${fill('|-', 4000)}\n${fill('a\n', 11_000)}`,
        ],
        ['words with emphasis in one block', fill('*a* ')],
        ['lines that end as on an old computer', fill('> a\rb\r', 200_000)],
        ['tasks', fill('- [ ] a\n', 200_000)],
    ])('has many %s', (_, body) => {
        expect(costsTooMuch(body)).toBe(true)
    })
})
