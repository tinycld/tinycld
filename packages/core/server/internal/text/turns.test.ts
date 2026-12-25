import { diffSteps } from '@tinycld/core/server/internal/text/diff'
import { atOnce, inTurns, type Steps, TURN_MS } from '@tinycld/core/server/internal/text/turns'
import { MAX_HTML_LENGTH_IN_HOOK, plainText } from '@tinycld/core/server/text/html'
import { diffHtml } from '@tinycld/core/server/text/htmldiff'
import { Tokenizer } from 'parse5'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// The clock moves only when a step moves it, so the speed of the machine is not in the result

const STEP_MS = 15
/** The time of each turn. A timer starts a new one. */
let turns: number[]

beforeEach(() => {
    turns = [0]
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.stubGlobal('setTimeout', (next: () => void) => {
        queueMicrotask(() => {
            turns.push(0)
            next()
        })
    })
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
})

function* work(count: number): Steps<string> {
    for (let step = 0; step < count; step += 1) {
        vi.setSystemTime(Date.now() + STEP_MS)
        turns[turns.length - 1] += STEP_MS
        yield
    }
    return 'done'
}

test('a turn ends after the first step that passes its time', async () => {
    await expect(inTurns(work(10))).resolves.toBe('done')
    expect(turns).toEqual([45, 45, 45, 15])
    expect(Math.max(...turns)).toBeLessThan(TURN_MS + STEP_MS)
})

const fill = (count: number, part: (i: number) => string) =>
    Array.from({ length: count }, (_, i) => part(i)).join('')

function countSteps(steps: Steps<string>): number {
    let count = 1
    while (!steps.next().done) count += 1
    return count
}

// A step has no clock. So each kind of work that grows with the text must stop after a part of it
test.each<[string, (side: string) => string, number]>([
    // 4,096 characters in a step, for each text
    ['the parse of a long text', () => 'a'.repeat(90_000), 2 * 21],
    // A step for each block of each text, and one for each block of the output
    ['many blocks', () => fill(1000, i => `<p>${i}</p>`), 3000],
    ['many list items', () => `<ul>${fill(1000, i => `<li>${i}</li>`)}</ul>`, 3000],
    // As above, and a step for the words of each changed block
    ['many changed blocks', side => fill(1000, i => `<p>a ${i} ${side}</p>`), 4000],
    // 1,000,000 cells, 20,000 in a step
    ['the words of a long block', side => `<p>${fill(1000, i => `${side}${i} `)}</p>`, 50],
])('%s stops often', (_name, make, least) => {
    expect(countSteps(diffSteps(make('a'), make('b')))).toBeGreaterThanOrEqual(least)
})

// The time of a compare depends on the machine, so these count its work
test('a compare of 500 blocks reads the texts in large parts, and its steps grow with the blocks', () => {
    const paragraph = (i: number, end: string) =>
        `<p>Paragraph ${i} of the <strong>report</strong> has a few words to compare, the ${end}.</p>`
    const make = (changed: string) => fill(500, i => paragraph(i, i % 10 === 0 ? changed : 'same'))
    const [from, to] = [make('old'), make('new')]
    // The parser reads each character that is not in a tag or a large part with this
    const tokenizer = Tokenizer.prototype as unknown as { _stateData(cp: number): void }
    const readOne = vi.spyOn(tokenizer, '_stateData')
    // The parts of the texts, their blocks, the parts of the table of blocks, the changed blocks, the output, and the end
    expect(countSteps(diffSteps(from, to))).toBe(2 * 11 + 2 * 500 + 12 + 50 + 500 + 1)
    expect(readOne).toHaveBeenCalled()
    expect(readOne.mock.calls.length).toBeLessThan((from.length + to.length) / 5)
})

describe('with a clock that is one step later at each look', () => {
    beforeEach(() => {
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => {
            now += STEP_MS
            return now
        })
    })

    test('diffHtml does its work in turns', async () => {
        const [from, to] = ['a', 'b'].map(side => fill(10, i => `<p>a ${i} ${side}</p>`))
        await expect(diffHtml(from, to)).resolves.toBe(atOnce(diffSteps(from, to)))
        expect(turns.length).toBeGreaterThan(10)
    })

    test('plainText does its work in turns', async () => {
        const text = 'a'.repeat(90_000)
        await expect(plainText(text)).resolves.toBe(text)
        expect(turns.length).toBeGreaterThan(5)
    })

    test('plainText sets no timer for a text that is short enough for a hook', async () => {
        const text = 'a'.repeat(MAX_HTML_LENGTH_IN_HOOK)
        await expect(plainText(text)).resolves.toBe(text)
        expect(turns).toHaveLength(1)
        await plainText(`${text}a`)
        expect(turns.length).toBeGreaterThan(1)
    })
})

test('work that is shorter than a turn sets no timer', async () => {
    await expect(inTurns(work(2))).resolves.toBe('done')
    expect(turns).toEqual([30])
})
