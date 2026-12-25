import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { CALL_MEMORY } from '@tinycld/core/server/internal/call-memory'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import { TURN_MS } from '@tinycld/core/server/internal/text/turns'
import { MAX_DEPTH, MAX_HTML_LENGTH, MAX_NODES } from '@tinycld/core/server/text/html'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// `plainText` and `diffHtml` in the engine of the server, in routes of a feature package, with the memory of a call

const SERVER = `
import { routes } from 'ferrobase:server'
import { HtmlLimitError, plainText } from '@tinycld/core/server/text/html'
import { diffHtml } from '@tinycld/core/server/text/htmldiff'
import { diffSteps, inTurns, plainSteps } from '@tinycld/core/server/text/steps-of-test'

const answer = async work => {
    try {
        const start = Date.now()
        const out = await work()
        return Response.json({ out, ms: Date.now() - start })
    } catch (error) {
        if (!(error instanceof HtmlLimitError)) throw error
        return Response.json({ code: error.code })
    }
}

routes.post(
    '/plain',
    async request => {
        const { from } = await request.json()
        return answer(() => plainText(from))
    },
    { public: true }
)

function* timed(steps) {
    const times = []
    for (;;) {
        const start = Date.now()
        const step = steps.next()
        times.push(Date.now() - start)
        if (step.done) return times
        yield
    }
}
routes.post(
    '/diff-steps',
    async request => {
        const { from, to } = await request.json()
        return Response.json({ times: await inTurns(timed(diffSteps(from, to))) })
    },
    { public: true }
)
routes.post(
    '/plain-steps',
    async request => {
        const { from } = await request.json()
        return Response.json({ times: await inTurns(timed(plainSteps(from))) })
    },
    { public: true }
)

routes.post(
    '/diff',
    async request => {
        const { from, to } = await request.json()
        return answer(() => diffHtml(from, to))
    },
    { public: true }
)
`

// A package cannot import an internal file of core, so the copy of the app has this file that gives them
const STEPS = `
export { diffSteps } from '@tinycld/core/server/internal/text/diff'
export { plainSteps } from '@tinycld/core/server/internal/text/plain'
export { inTurns } from '@tinycld/core/server/internal/text/turns'
`

// In MiB. On Linux the engine adds 8 bytes to each allocation (`MALLOC_OVERHEAD`), so a case that fits on macOS can have
// no memory there: a tree of many nodes took about 1.7 MiB more. So macOS has 2 MiB less than Linux, and finds such a
// fault before CI does. Both are under `CALL_MEMORY`, the memory of a call of a server.
const MEMORY_OF_TEST = process.platform === 'darwin' ? CALL_MEMORY - 3 : CALL_MEMORY - 1

let app: ScratchApp
let server: TestServer
const directory = mkdtempSync(join(tmpdir(), 'tinycld-text-runtime-'))

beforeAll(async () => {
    app = makeScratchApp({ 'server/index.ts': SERVER })
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/text/steps-of-test.ts'), STEPS)
    vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_CALL_MEMORY_MB', String(MEMORY_OF_TEST))
    vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_IDLE_RUNTIMES', '0')
    server = await startWithLog(directory, binary =>
        startServer({ app: app.dir, binary, env: 'test' })
    )
}, 120_000)

afterAll(async () => {
    await server?.stop()
    vi.unstubAllEnvs()
    app?.remove()
    rmSync(directory, { recursive: true, force: true })
})

interface Answer {
    out: string
    ms: number
    code?: string
    /** Of the two `-steps` routes: the ms of each step of the work. */
    times: number[]
}

type StepsPath = 'plain-steps' | 'diff-steps'

async function call(path: 'plain' | 'diff' | StepsPath, from: string, to = ''): Promise<Answer> {
    let answer: Answer | undefined
    // With the log of the call: only it says that a call had no memory
    await withLog(server, async () => {
        const response = await server.fetch(`/api/widgets/${path}`, {
            method: 'POST',
            body: JSON.stringify({ from, to }),
        })
        if (!response.ok) throw new Error(`${path}: ${response.status}`)
        answer = await response.json()
    })
    if (!answer) throw new Error(`${path} gave no answer`)
    return answer
}

/** A document of `count` paragraphs with formatting. Each tenth one has one more word in the other version. */
const document = (count: number, changed: string) =>
    Array.from({ length: count }, (_, i) => {
        const end = i % 10 === 0 ? changed : 'same'
        return `<p>Paragraph ${i} of the <strong>report</strong> has a few words to compare, the ${end}.</p>`
    }).join('')

test('both functions work in the server', async () => {
    const source = '<p>a &amp; &eacute; &notin;</p><ul><li>one</li></ul>'
    expect((await call('plain', source)).out).toBe('a & é ∉ one')
    expect((await call('diff', '<p>the quick fox</p>', '<p>the slow fox</p>')).out).toBe(
        '<p>the <del>quick</del> <ins>slow</ins> fox</p>'
    )
})

// Its time is only for `docs/v1/notify-speed.md`: the same work takes twice as long on one CI machine as on another.
// `turns.test.ts` counts the work.
test('compares two texts of 500 blocks', async () => {
    const from = document(500, 'old')
    const to = document(500, 'new')
    const times: number[] = []
    for (let run = 0; run < 7; run += 1) {
        const { out, ms } = await call('diff', from, to)
        expect(out).toContain('<ins>new.</ins>')
        times.push(ms)
    }
    times.sort((a, b) => a - b)
    process.stdout.write(`diffHtml of 500 blocks, ${from.length} characters each, ms: ${times}\n`)
})

// Texts at the limits: each one must fit in the memory of a call, also as both sides of a compare
const fill = (part: (i: number) => string, count: number) =>
    Array.from({ length: count }, (_, i) => part(i)).join('')
const LENGTH = MAX_HTML_LENGTH

const LARGEST: [string, (side: string) => string][] = [
    ['one text', side => `${side}${'a'.repeat(LENGTH - 1)}`],
    ['one block of words', side => `<p>${`${side} `.repeat((LENGTH - 7) / 2)}</p>`],
    ['one block of words that all differ', side => `<p>${fill(i => `${side}${i} `, 10_000)}</p>`],
    ['text that is not Latin', side => `<p>${side}${'ü€'.repeat((LENGTH - 8) / 2)}</p>`],
    ['text to escape', side => `<p>${side}${'&'.repeat(LENGTH - 8)}</p>`],
    ['the most nodes, as blocks', side => fill(i => `<p>${side} ${i} is text.</p>`, MAX_NODES)],
    [
        'the most nodes, as inline parts',
        side => `<p>${fill(i => `<b>${side}${i}</b> `, MAX_NODES - 1)}</p>`,
    ],
    [
        'the most nodes, as list items',
        side => `<ul>${fill(i => `<li class="x">${side} ${i}</li>`, MAX_NODES - 1)}</ul>`,
    ],
    [
        'the most nodes and the most text',
        side => `<ul>${fill(i => `<li>${side} ${i} of a long list</li>`, MAX_NODES - 1)}</ul>`,
    ],
    // 1,200 blocks by 1,200 is about the largest table of blocks
    ['the largest table of blocks', side => fill(i => `<p>${side}${i}</p>`, 1200)],
    ['the most blocks with word marks', side => fill(i => `<p>a ${i} ${side}</p>`, 1200)],
    // All limits together: the most nodes and characters, many pairs of blocks, and large word tables
    [
        'the most work of all limits together',
        side => {
            const blocks =
                fill(i => `<p>${side} <b>x${i}</b></p>`, 1000) +
                fill(i => `<p>${side} x${i} y</p>`, 989) +
                fill(i => `<p>${side}${i} ${'w '.repeat(543)}${side}</p>`, 10) +
                `<p>${side}`
            return blocks + '&'.repeat(LENGTH - 10 - blocks.length)
        },
    ],
    // The same, with a start that is equal in both texts, so that the compare is made and uses all its cells
    [
        'the most work of a compare that is made',
        side => {
            const blocks =
                fill(i => `<p>s <b>x${i}</b></p>`, 1000) +
                fill(i => `<p>${side} x${i} y</p>`, 989) +
                fill(i => `<p>${side}${i} ${'w '.repeat(543)}${side}</p>`, 10) +
                `<p>${side}`
            return blocks + '&'.repeat(LENGTH - 10 - blocks.length)
        },
    ],
    [
        'many elements with attributes',
        side => fill(i => `<p id="p${i}" class="${side} b c" data-x="1">${i}</p>`, 1800),
    ],
    [
        'the most comments',
        side => `<p>${side}</p>${fill(i => `<!--${side}${i}-->`, MAX_NODES - 1)}`,
    ],
    ['the deepest elements', side => `${'<div>'.repeat(MAX_DEPTH - 1)}<p>${side}</p>`],
    [
        'blocks as deep as they can be',
        side =>
            fill(
                () => `${'<div>'.repeat(MAX_DEPTH - 1)}${side}${'</div>'.repeat(MAX_DEPTH - 1)}`,
                30
            ),
    ],
    ['one element with many attributes', side => `<p ${fill(i => `${side}${i} `, 14_000)}>x</p>`],
    [
        'many blocks with many words each',
        side => fill(i => `<p>${side}${i} ${'w '.repeat(1000)}${side}</p>`, 45),
    ],
]

/**
 * The ms of the longest step of the work. The steps are the same each time, so the shortest time of a step in three calls
 * is its work: a pause of the machine makes a step long in one of them, and a step with much work is long in all of them.
 */
async function longestStep(path: StepsPath, from: string, to?: string): Promise<number> {
    const { times: first } = await call(path, from, to)
    const { times: second } = await call(path, from, to)
    const { times: third } = await call(path, from, to)
    expect([second.length, third.length]).toEqual([first.length, first.length])
    return Math.max(...first.map((time, step) => Math.min(time, second[step], third[step])))
}

// The server stops a call that has one second of JavaScript in a turn. A turn is over at the first end of a step after
// `TURN_MS`, as `turns.test.ts` shows, so the longest step tells the longest turn. Half of the second is about four times
// what the slowest CI machine needs (40 ms, and a step of 81 ms).
const LONGEST_TURN_MS = 500

describe.each(LARGEST)('a text at a limit: %s', (name, make) => {
    const from = make('a')
    const to = make('b')

    test('is compared with another one, and read', async () => {
        expect(from.length).toBeLessThanOrEqual(MAX_HTML_LENGTH)
        expect(to.length).toBeLessThanOrEqual(MAX_HTML_LENGTH)
        const diff = await call('diff', from, to)
        expect(diff.code).toBeUndefined()
        const plain = await call('plain', to)
        expect(plain.code).toBeUndefined()
        process.stdout.write(
            `${name}: ${to.length} characters, diffHtml ${diff.ms} ms, plainText ${plain.ms} ms\n`
        )
    })

    test('has no long turn in the compare', async () => {
        const longest = await longestStep('diff-steps', from, to)
        process.stdout.write(`${name}: longest step of diffHtml ${longest} ms\n`)
        expect(TURN_MS + longest).toBeLessThanOrEqual(LONGEST_TURN_MS)
    })

    test('has no long turn in the read', async () => {
        const longest = await longestStep('plain-steps', to)
        process.stdout.write(`${name}: longest step of plainText ${longest} ms\n`)
        expect(TURN_MS + longest).toBeLessThanOrEqual(LONGEST_TURN_MS)
    })
})

// Each of these made the work or the output of a compare the items times the size of one tag
const items = (count: number) => fill(i => `<li>k${i}`, count)
const numbered = `<ol title="${'t'.repeat(80_000)}">${'<li>b'.repeat(MAX_NODES - 10)}</ol>`
const attributes = `<ol ${fill(i => `a${i} `, 2400)}>${'<li>b'.repeat(MAX_NODES - 10)}</ol>`
const splits = (title: number): [string, string] => [
    fill(i => `<ul><li>k${i}</ul><p>g${i}</p>`, 700),
    `<ul title="${'€'.repeat(title)}">${items(700)}</ul>`,
]

const quotes = (): [string, string] => {
    const side = (first: string) => `<p>${first}€${'"'.repeat(MAX_HTML_LENGTH - 10)}</p>`
    return [side('a'), side('b')]
}

test.each([
    ['a list with a long attribute', numbered, numbered, false],
    ['a list with many attributes', attributes, attributes, false],
    ['a list that many removed blocks split', ...splits(80_000), true],
    ['the longest output of a split list', ...splits(650), false],
    // Each quote is five characters in the output. The `€` makes each character of the text take two bytes
    ['the longest output of text to escape', ...quotes(), true],
])('the server compares %s', async (name, from, to, isTooLong) => {
    const diff = await call('diff', from, to)
    expect(diff.code).toBeUndefined()
    expect(diff.out.includes('data-changed="too-large"')).toBe(isTooLong)
    process.stdout.write(`${name}: ${diff.out.length} characters out, diffHtml ${diff.ms} ms\n`)
})

test.each([
    [
        'attributes that the parser writes again',
        `<p><b title="${'t'.repeat(5000)}"></p>${'<p>x</p>'.repeat(500)}`,
        'html_too_large',
    ],
    [
        'many formatting elements that all differ',
        fill(i => `<b a${i} b c d e f>`, MAX_NODES - 10),
        'html_too_deep',
    ],
    ['a text that is too long', 'a'.repeat(MAX_HTML_LENGTH + 1), 'html_too_large'],
    // The parser stops at the depth, before these have too many elements
    ['10,000 nested lists', '<ul><li>'.repeat(10_000), 'html_too_deep'],
    ['10,000 nested quotes', '<blockquote>'.repeat(10_000), 'html_too_large'],
    ['5,000 nested quotes', '<blockquote>'.repeat(5000), 'html_too_deep'],
    ['10,000 nested templates', '<template>'.repeat(10_000), 'html_too_large'],
    ['one element too deep', '<div>'.repeat(MAX_DEPTH + 1), 'html_too_deep'],
    [
        'formatting that the parser opens again',
        `<p>${fill(i => `<b id=${i}>`, 80)}</p>${'<p>x</p>'.repeat(5000)}`,
        'html_too_many_nodes',
    ],
])('the server refuses %s with a code', async (_name, source, code) => {
    expect((await call('plain', source)).code).toBe(code)
    expect((await call('diff', '<p>a</p>', source)).code).toBe(code)
})
