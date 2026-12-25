import { rowInPlaceOf } from '@tinycld/core/client/internal/components/labels/row-in-place'
import { expect, test } from 'vitest'

test.each([
    ['the row that is still there', 'b', ['a', 'b', 'c'], 'b'],
    ['the next row after a delete', 'b', ['a', 'c'], 'c'],
    ['the row before it after a delete of the last one', 'c', ['a', 'b'], 'b'],
    ['the next one that is left, when more rows went', 'a', ['c'], 'c'],
    ['the nearest one before it, when each row after it went', 'b', ['a', 'new'], 'a'],
    ['no row, when none is left', 'b', [], undefined],
])('%s gets the focus', (_name, id, now, expected) => {
    expect(rowInPlaceOf(id, ['a', 'b', 'c'], now)).toBe(expected)
})
