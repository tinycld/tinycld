import {
    type BaseCommentRow,
    buildThreads,
    commentProblem,
    groupCommentsByKey,
    hasUnresolvedThreads,
    mentionsAsMarkdown,
    parseMentions,
} from '@tinycld/core/shared/lib/comments'
import { describe, expect, test } from 'vitest'

const idsOf = (body: string) => parseMentions(body).map(({ userId }) => userId)

describe('parseMentions', () => {
    test('a text with no token has none', () => {
        for (const body of ['', 'plain text', '[@ann] [[ann]] [[@ no spaces]] @ann']) {
            expect(parseMentions(body)).toEqual([])
        }
    })

    test('gives the id and the place of each token, with a name and without one', () => {
        expect(parseMentions('hey [[@ann-1]] and[[@bo_2|Bo Li]]!')).toEqual([
            { userId: 'ann-1', range: { from: 4, to: 14 } },
            { userId: 'bo_2', range: { from: 18, to: 33 } },
        ])
    })

    test('gives each person one time, at the first place', () => {
        const mentions = parseMentions('[[@ann]] [[@bo]] [[@ann|Ann]]')
        expect(mentions.map(({ userId, range }) => [userId, range.from])).toEqual([
            ['ann', 0],
            ['bo', 9],
        ])
    })

    test('two calls give the same answer', () => {
        expect(idsOf('[[@ann]]')).toEqual(idsOf('[[@ann]]'))
    })
})

test('mentionsAsMarkdown writes the name of now, and a name cannot bring Markdown', () => {
    const names = new Map<string, string | null>([
        ['ann', 'Ann Lee'],
        ['eve', '[x](https://evil.test)'],
        ['nobody', null],
    ])
    const shown = (body: string) => mentionsAsMarkdown(body, id => names.get(id))
    // The escaped form is a mention too, as in the editor
    expect(shown('**Hi** [[@ann|Ann Old]], \\[\\[@ann\\]\\]')).toBe('**Hi** @Ann Lee, @Ann Lee')
    expect(shown('[[@eve]]')).toBe('@\\[x\\]\\(https\\://evil\\.test\\)')
    expect(shown('[[@nobody|Bo]] [[@later|Cy]] [[@later]]')).toBe('Bo @Cy @someone')
})

describe('commentProblem', () => {
    const ID = '01JGFJJZ0000000000000000AA'
    const people = (count: number) =>
        Array.from({ length: count }, (_, index) => `[[@${index}|P]]`).join(' ')

    test('a comment needs a text', () => {
        expect(commentProblem(' \n ')).toMatch(/Write/)
        expect(commentProblem('a')).toBeNull()
        expect(commentProblem(`[[@${ID}|Ann]]`)).toBeNull()
    })

    test('counts the characters that the user sees, and not the ids', () => {
        const mention = `[[@${ID}|Ann]]`
        expect(commentProblem('a'.repeat(4000))).toBeNull()
        expect(commentProblem('a'.repeat(4001))).toMatch(/4,000/)
        expect(commentProblem('a'.repeat(10_000), 10_000)).toBeNull()
        expect(commentProblem('a'.repeat(10_001), 10_000)).toMatch(/10,000/)
        expect(commentProblem('a'.repeat(3996) + mention)).toBeNull()
        expect(commentProblem('a'.repeat(3997) + mention)).toMatch(/4,000/)
    })

    test('a token cannot hide a long text', () => {
        expect(commentProblem(`[[@${'a'.repeat(5000)}|Ann]]`)).toMatch(/4,000/)
        expect(commentProblem(`[[@${ID}|${'a'.repeat(5000)}]]`)).toMatch(/4,000/)
        // The reader sees none of these characters
        for (const hidden of [' ', '\u202e']) {
            expect(commentProblem(`[[@${ID}|A${hidden.repeat(5000)}]]`)).toMatch(/4,000/)
        }
    })

    test('a small limit has place for the ids of the people that a comment can mention', () => {
        // 120 characters that the reader sees, and 1,400 of tokens
        const body = Array.from(
            { length: 40 },
            (_, index) => `[[@${ID.slice(2)}${String(index).padStart(2, '0')}|A]]`
        ).join(' ')
        expect(commentProblem(body, 200)).toBeNull()
        expect(commentProblem(`${body} ${'a'.repeat(100)}`, 200)).toMatch(/200/)
    })

    test('at most 40 people', () => {
        expect(commentProblem(people(40))).toBeNull()
        expect(commentProblem(people(41))).toMatch(/40 people/)
        expect(commentProblem('[[@ann]] '.repeat(41))).toBeNull()
    })
})

interface PlacedRow extends BaseCommentRow {
    place: string
}

const row = (values: Partial<PlacedRow>): PlacedRow => ({
    id: 'a',
    parent_id: null,
    body: '',
    resolved_at: null,
    author: 'ann',
    author_name: 'Ann',
    created_at: 1,
    place: 'x',
    ...values,
})

test('groupCommentsByKey puts the rows of a place together', () => {
    const rows = [row({ id: 'a' }), row({ id: 'b', place: 'y' }), row({ id: 'c' })]
    const groups = groupCommentsByKey(rows, ({ place }) => place)
    expect([...groups].map(([key, found]) => [key, found.map(({ id }) => id)])).toEqual([
        ['x', ['a', 'c']],
        ['y', ['b']],
    ])
})

describe('buildThreads', () => {
    const shapeOf = (rows: PlacedRow[]) =>
        buildThreads(rows).map(({ root, replies }) => [root.id, replies.map(({ id }) => id)])

    test('the oldest is first, and the id decides for the same time', () => {
        const rows = [
            row({ id: 'late', created_at: 9 }),
            row({ id: 'b' }),
            row({ id: 'reply-2', parent_id: 'a', created_at: 3 }),
            row({ id: 'reply-1', parent_id: 'a', created_at: 2 }),
            row({ id: 'a' }),
        ]
        expect(shapeOf(rows)).toEqual([
            ['a', ['reply-1', 'reply-2']],
            ['b', []],
            ['late', []],
        ])
    })

    test('only the first comment says if the thread is resolved', () => {
        const threads = buildThreads([
            row({ id: 'a', resolved_at: 7 }),
            row({ id: 'b' }),
            row({ id: 'c', parent_id: 'b', resolved_at: 8 }),
        ])
        expect(threads.map(({ resolvedAt }) => resolvedAt)).toEqual([7, null])
    })

    test('a reply with no first comment does not show', () => {
        expect(shapeOf([row({ parent_id: 'gone' })])).toEqual([])
    })
})

test('hasUnresolvedThreads looks only at the first comments', () => {
    expect(hasUnresolvedThreads(undefined)).toBe(false)
    expect(hasUnresolvedThreads([])).toBe(false)
    expect(hasUnresolvedThreads([row({ resolved_at: 7 }), row({ id: 'b' })])).toBe(true)
    expect(hasUnresolvedThreads([row({ resolved_at: 7 }), row({ id: 'b', parent_id: 'a' })])).toBe(
        false
    )
})
