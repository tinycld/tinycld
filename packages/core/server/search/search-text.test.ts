import { newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { searchText } from '@tinycld/core/shared/lib/search/search-text'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const NEXT_LINE = String.fromCodePoint(0x85)
const NUL = String.fromCodePoint(0)
const ESCAPE = String.fromCodePoint(0x1b)
const LONE_SURROGATE = String.fromCharCode(0xd83e)

test.each<[string, string[], string[], string]>([
    [
        'the excluded terms first, and the last term bare',
        ['a b', 'plan'],
        ['draft'],
        '-"draft" "a b" plan',
    ],
    ['a quote has no escape', ['say "hi"', 'plan'], ['draft'], '-"draft" "say hi" plan'],
    ['an included term never excludes', ['-plan'], [], 'plan'],
    ['also with more than one hyphen', ['- -plan'], [], 'plan'],
    ['a hyphen in a term stays', ['budget-2026'], ['re-use'], '-"re-use" budget-2026'],
    // Bare, it would be two terms, which match in any order and place
    ['the last term is in quotes when it has white space', ['brown fo'], [], '"brown fo"'],
    ['white space of each kind', [`\ta \n${NEXT_LINE} b `, `\u00a0c${NEXT_LINE}`], [], '"a b" c'],
    [
        'a control character and half of a surrogate pair separate words',
        [`a${NUL}b`, `c${ESCAPE}d${LONE_SURROGATE}e`, 'f'],
        [],
        '"a b" "c d e" f',
    ],
    ['a pair of surrogates stays', ['🦊'], [], '🦊'],
    ['a term with nothing left goes away', ['plan', '"', ' ', '-'], ['""', '-'], 'plan'],
    ['no term', [], [], ''],
])('%s', (_case, include, exclude, text) => {
    expect(searchText({ include, exclude })).toBe(text)
})

// The texts above are only right when the engine reads them so
describe('the engine finds what `include` and `exclude` say', () => {
    const SCHEMA = `
import { and, collection, defineSchema, text } from '@ferrobase/client/schema'
const everyone = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }
const withIndex = analyzer =>
    collection({ fields: { title: text() }, rules: everyone, search: { fields: ['title'], analyzer } })
export default defineSchema({
    words: withIndex('words'),
    parts: withIndex('trigram'),
    forms: withIndex('english'),
})
`
    const TITLES = [
        'brown fox',
        'fox, then brown',
        'brown foal draft',
        'say "hi" plan',
        'say it, hi plan',
        'a plan',
        'budget-2026',
        '2026 budget',
        '🦊 den',
    ]

    let app: ScratchApp
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    let member: SignedInClient

    beforeAll(async () => {
        app = makeScratchApp({ 'schema.ts': SCHEMA })
        addPage(app)
        app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
        server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
        clients = testClients(server)
        member = await clients.signIn('member')
        for (const title of TITLES) {
            await insert(member, 'widgets/words', { id: newId(), title })
            await insert(member, 'widgets/parts', { id: newId(), title })
            await insert(member, 'widgets/forms', { id: newId(), title })
        }
    })

    afterAll(async () => {
        clients?.close()
        try {
            await server?.stop()
        } finally {
            app?.remove()
        }
    })

    const find = (collection: string, include: string[], exclude: string[]) =>
        new Promise<string[]>((resolve, reject) => {
            const end = member.connection.subscribe(
                `widgets/${collection}`,
                {
                    where: null,
                    search: { text: searchText({ include, exclude }), prefix: true },
                    orderBy: [{ field: 'title', direction: 'asc', nulls: 'last' }],
                    limit: 20,
                },
                {
                    onSnapshot(rows) {
                        resolve(rows.map(({ title }) => String(title)))
                        queueMicrotask(() => end())
                    },
                    onDelta() {},
                    onInsert() {},
                    onUpdate() {},
                    onDelete() {},
                    onError: reject,
                }
            )
        })

    test.each<[string, string[], string[], string[]]>([
        ['each term, in any order', ['fox', 'brown'], [], ['brown fox', 'fox, then brown']],
        [
            'the start of the last word',
            ['brown', 'fo'],
            [],
            ['brown fox', 'fox, then brown', 'brown foal draft'],
        ],
        ['only whole words before the last one', ['bro', 'fox'], [], []],
        [
            'no row with an excluded term',
            ['brown', 'fo'],
            ['draft'],
            ['brown fox', 'fox, then brown'],
        ],
        ['no row with an excluded text', ['fox'], ['brown fox'], ['fox, then brown']],
        ['an excluded term is a whole word', ['foal'], ['dra'], ['brown foal draft']],
        ['words side by side', ['brown fox'], [], ['brown fox']],
        ['a last term with white space has only whole words', ['brown fo'], [], []],
        [
            'a term with a control character and half of a surrogate pair',
            [`brown${NUL}fox${LONE_SURROGATE}`],
            [`${NEXT_LINE}draft`],
            ['brown fox'],
        ],
        ['words side by side before another term', ['brown fox', 'bro'], [], ['brown fox']],
        ['a term with quotes', ['say "hi"', 'plan'], [], ['say "hi" plan']],
        [
            'a term that starts with a hyphen',
            ['-plan'],
            [],
            ['say "hi" plan', 'say it, hi plan', 'a plan'],
        ],
        ['a term with a hyphen in it', ['budget-20'], [], ['budget-2026']],
        ['one letter is a whole word', ['a'], [], ['a plan']],
        [
            'a sign beside a word',
            ['plan', '!!!'],
            [],
            ['say "hi" plan', 'say it, hi plan', 'a plan'],
        ],
        ['nothing for only signs', ['!!!'], [], []],
        ['nothing for only quotes', ['"'], [], []],
        ['nothing for an excluded term alone', [], ['draft'], []],
        ['an excluded sign excludes nothing', ['foal'], ['!!!', '"'], ['brown foal draft']],
        ['a picture', ['🦊'], [], ['🦊 den']],
        [
            'a letter case that differs',
            ['BROWN', 'FO'],
            ['DRAFT'],
            ['brown fox', 'fox, then brown'],
        ],
    ])('%s', async (_case, include, exclude, titles) => {
        expect((await find('words', include, exclude)).sort()).toEqual(titles.sort())
    })

    test.each<[string, string[], string[], string[]]>([
        ['a part of a word', ['row', 'fox'], ['draft'], ['brown fox', 'fox, then brown']],
        // A sign in place of the space would find nothing here
        ['words side by side', ['brown fo'], ['raf'], ['brown fox']],
        ['a term of two characters limits nothing', ['zz', 'foal'], ['br'], ['brown foal draft']],
        ['nothing for a term of two characters alone', ['fo'], [], []],
    ])('with an index of parts: %s', async (_case, include, exclude, titles) => {
        expect((await find('parts', include, exclude)).sort()).toEqual(titles.sort())
    })

    test('with an English index, a term finds the forms of a word', async () => {
        const titles = ['say "hi" plan', 'say it, hi plan']
        expect((await find('forms', ['plans', 'say'], [])).sort()).toEqual(titles)
        expect(await find('words', ['plans', 'say'], [])).toEqual([])
    })
})
