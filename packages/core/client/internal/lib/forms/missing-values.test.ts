import { expect, it } from 'vitest'
import { fillMissing } from './missing-values'

it('gives null to each name that has no value, and changes nothing else', () => {
    const values = { a: 'x', list: [{ id: 1, hint: 'h' }, { id: 2 }], gone: undefined }
    const names = ['a', 'b', 'gone', 'list.0.hint', 'list.1.hint', 'list.1.deep.key', 'list.5.hint']
    expect(fillMissing(values, names)).toEqual({
        a: 'x',
        b: null,
        gone: null,
        list: [
            { id: 1, hint: 'h' },
            { id: 2, hint: null },
        ],
    })
    expect(values).toEqual({ a: 'x', list: [{ id: 1, hint: 'h' }, { id: 2 }], gone: undefined })
})

it('makes no list longer', () => {
    expect(fillMissing({ list: ['x'] }, ['list.0', 'list.1'])).toEqual({ list: ['x'] })
})
