import { searchAnswerSchema } from '@tinycld/core/shared/lib/search/types'
import { expect, test } from 'vitest'

const ROW = { id: '1', title: 'Plan', at: 5 }

test('takes a full answer and an empty one', () => {
    const fields = { book: 'b1', pages: 3, starred: true }
    const full = { rows: [{ ...ROW, subtitle: 'Ann', meta: 'Work', fields }], more: true }
    expect(searchAnswerSchema.parse(full)).toEqual(full)
    expect(searchAnswerSchema.parse({ rows: [], more: false })).toEqual({ rows: [], more: false })
    expect(
        searchAnswerSchema.parse({ rows: [{ ...ROW, at: null }], more: false }).rows[0]?.at
    ).toBeNull()
})

test('takes no name of a package from the answer', () => {
    const answer = { rows: [{ ...ROW, package: 'other' }], more: false }
    expect(searchAnswerSchema.parse(answer).rows).toEqual([ROW])
})

test.each([
    ['nothing', null],
    ['no rows', { rows: null, more: false }],
    ['no `more`', { rows: [] }],
    ['a row with no date', { rows: [{ id: '1', title: 'Plan' }], more: false }],
    ['a date as text', { rows: [{ ...ROW, at: '2026-12-23' }], more: false }],
    ['a row with no id', { rows: [{ ...ROW, id: '' }], more: false }],
    ['an object as a field', { rows: [{ ...ROW, fields: { a: {} } }], more: false }],
])('refuses %s', (_name, answer) => {
    expect(searchAnswerSchema.safeParse(answer).success).toBe(false)
})
