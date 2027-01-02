import {
    matchLine,
    recordValues,
    storedValueText,
} from '@tinycld/core/client/internal/lib/automation/rule-values'
import type { CatalogField } from '@tinycld/core/shared/internal/lib/automation/api'
import { formatDate } from '@tinycld/core/shared/lib/format-utils'
import { expect, test } from 'vitest'

const FIELDS: CatalogField[] = [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'is_new', label: 'New', type: 'boolean' },
    { key: 'made', label: 'Made at', type: 'date' },
    { key: 'shelf', label: 'Shelf', type: 'relation', relationTarget: 'gadgets/shelves' },
]

test('the values have the names of the trigger, in its order, and the unknown ones come last', () => {
    const at = Date.UTC(2026, 4, 6, 12)
    const summary = { 'fields.color': ['red', 'blue'], made: at, is_new: false, name: 'Lamp' }
    expect(recordValues(summary, FIELDS)).toEqual([
        { key: 'name', label: 'Name', text: 'Lamp' },
        { key: 'is_new', label: 'New', text: 'no' },
        { key: 'made', label: 'Made at', text: formatDate(at) },
        { key: 'fields.color', label: 'color', text: 'red, blue' },
    ])
})

// Without the package, nothing says that the field is a relation
test('an id of a record in an unknown field is left out', () => {
    const summary = { twin: '01KDVDNA003ZGS3BZW6J0X6Y13', title: 'Lamp' }
    expect(recordValues(summary, [])).toEqual([{ key: 'title', label: 'title', text: 'Lamp' }])
})

test('a stored value of an unknown field is shown, and an id is not', () => {
    expect(storedValueText('Lamp')).toBe('Lamp')
    expect(storedValueText(7)).toBe('7')
    expect(storedValueText('01KDVDNA003ZGS3BZW6J0X6Y13')).toBe('Unknown record')
})

test('a match with no value to show has a plain text, and no id', () => {
    const summary = { shelf: '01KDVDNA003ZGS3BZW6J0X6Y13' }
    expect(matchLine(summary, FIELDS)).toBe('Unknown record')
    expect(matchLine({ name: 'Lamp', is_new: true, color: 'red' }, FIELDS)).toBe('Lamp · yes')
})

test('an empty value, an object and the id of a relation are left out', () => {
    const empty = { name: '', is_new: null, shelf: 'an-id', x: { y: 1 } }
    for (const summary of [empty, null, undefined, 'text']) {
        expect(recordValues(summary, FIELDS)).toEqual([])
    }
})
