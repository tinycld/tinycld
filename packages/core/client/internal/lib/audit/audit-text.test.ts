import {
    detailsOf,
    searchTextOf,
    typeLabel,
    valueText,
    wordsOf,
} from '@tinycld/core/client/internal/lib/audit/audit-text'
import { expect, test } from 'vitest'

test.each([
    ['widgets/parts', 'Widgets: parts'],
    ['spare-widgets/old_parts', 'Spare widgets: old parts'],
    ['core/labels', 'Labels'],
    ['user_groups', 'User groups'],
])('the type %s shows as "%s"', (address, text) => {
    expect(typeLabel(address)).toBe(text)
})

test('a verb with a dot shows in words', () => {
    expect(wordsOf('restore.not_started')).toBe('Restore not started')
})

test('a redacted value is hidden, which differs from an empty one', () => {
    const details = detailsOf({
        changes: {
            token: { before: '[redacted]', after: '[redacted]', redacted: true },
            title: { before: null, after: 'Bolt' },
        },
        snapshot: null,
        metadata: null,
    })
    expect(details.map(({ field, values }) => [field, ...values.map(valueText)])).toEqual([
        ['token', 'Hidden'],
        ['title', 'Empty', 'Bolt'],
    ])
    const deleted = detailsOf({
        changes: null,
        snapshot: { token: '[redacted]', note: '' },
        metadata: null,
    })
    expect(deleted.map(({ values }) => valueText(values[0]))).toEqual(['Hidden', 'Empty'])
})

test('a search starts with a word of three characters', () => {
    expect(searchTextOf(' ab c ')).toBeNull()
    expect(searchTextOf('of udit')).toBe('"udit"')
})

test('a search has no mark of the query language, and is not too long for the server', () => {
    expect(searchTextOf('-late "big part"')).toBe('"-late" "big" "part"')
    const long = searchTextOf('🙂'.repeat(200)) ?? ''
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(256)
    expect((searchTextOf('abc '.repeat(100)) ?? '').split(' ').length).toBeLessThanOrEqual(16)
})
