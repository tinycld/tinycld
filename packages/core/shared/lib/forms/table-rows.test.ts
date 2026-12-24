import { describe, expect, it } from 'vitest'
import type { TableColumn } from './definition'
import {
    completeTableRows,
    moveRow,
    newTableRow,
    planTableWrites,
    storedRowsOf,
    type TableRowMapper,
    tableRowsOf,
    updatedFieldsOf,
} from './table-rows'

const columns: TableColumn[] = [
    { key: 'label', kind: 'text', label: 'Label', required: false, hidden: false },
    { key: 'qty', kind: 'number', label: 'Qty', required: false, hidden: false },
    { key: 'done', kind: 'toggle', label: 'Done', required: false, hidden: true },
    {
        key: 'double',
        kind: 'computed',
        label: 'Double',
        required: false,
        hidden: false,
        decimals: 0,
        expression: { mul: [{ var: 'qty' }, 2] },
    },
]

describe('newTableRow', () => {
    it('holds null in every editable column, hidden ones included, and nothing computed', () => {
        expect(newTableRow(columns, 'r1')).toEqual({ id: 'r1', label: null, qty: null, done: null })
    })
})

describe('completeTableRows', () => {
    it('adds the missing cells, reads a cleared number as null, and keeps other keys', () => {
        const out = completeTableRows(columns, [
            { id: 'a', label: 'A' },
            { id: 'b', label: 'B', qty: '', extra: 1, double: 9 },
        ])
        expect(out).toEqual([
            { id: 'a', label: 'A', qty: null, done: null },
            { id: 'b', label: 'B', qty: null, done: null, extra: 1, double: 9 },
        ])
    })

    it('keeps a cleared text cell as an empty string', () => {
        expect(completeTableRows(columns, [{ id: 'a', label: '' }])[0].label).toBe('')
    })
})

describe('moveRow', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

    it('moves a row one place up or down', () => {
        expect(moveRow(rows, 'b', -1).map(r => r.id)).toEqual(['b', 'a', 'c'])
        expect(moveRow(rows, 'b', 1).map(r => r.id)).toEqual(['a', 'c', 'b'])
    })

    it('returns the same array at an edge or for an unknown id', () => {
        expect(moveRow(rows, 'a', -1)).toBe(rows)
        expect(moveRow(rows, 'c', 1)).toBe(rows)
        expect(moveRow(rows, 'zz', 1)).toBe(rows)
    })
})

interface Line {
    id: string
    position: number
    item: string
}

const mapper: TableRowMapper<Line, { position: number; item: string }> = {
    toRow: line => ({ item: line.item }),
    positionOf: line => line.position,
    toRecord: (row, position) => ({ position, item: String(row.item ?? '') }),
}

describe('tableRowsOf', () => {
    it('orders by position, then id, and takes the id from the record', () => {
        const rows = tableRowsOf(
            [
                { id: 'z', position: 1, item: 'Z' },
                { id: 'b', position: 0, item: 'B' },
                { id: 'a', position: 0, item: 'A' },
            ],
            mapper
        )
        expect(rows).toEqual([
            { id: 'a', item: 'A' },
            { id: 'b', item: 'B' },
            { id: 'z', item: 'Z' },
        ])
    })
})

describe('storedRowsOf', () => {
    it('gives the rows in their order with the stored position of each one, also with a gap', () => {
        const lines = [
            { id: 'c', position: 3, item: 'C' },
            { id: 'a', position: 0, item: 'A' },
        ]
        expect(storedRowsOf(lines, mapper)).toEqual({
            rows: [
                { id: 'a', item: 'A' },
                { id: 'c', item: 'C' },
            ],
            positions: { a: 0, c: 3 },
        })
    })
})

/** Each row at its index. */
const inPlace = (rows: { id: string }[]) => new Map(rows.map(({ id }, i) => [id, [i]] as const))

describe('planTableWrites', () => {
    const a = { id: 'a', item: 'A' }
    const b = { id: 'b', item: 'B' }
    const c = { id: 'c', item: 'C' }

    it('writes each row whose stored position is not its place', () => {
        const stored = new Map([
            ['a', [0]],
            ['b', [1]],
            ['c', [3]],
        ])
        const plan = planTableWrites([a, b, c], [a, b, c], [], stored)
        expect(plan).toEqual({
            insert: [],
            update: [{ id: 'c', cells: {}, position: 2, before: { row: c, position: 3 } }],
            remove: [],
        })
        expect(updatedFieldsOf(mapper, plan.update[0])).toEqual({ position: 2 })
    })

    it('writes the position of a row when one of the positions that it can have is wrong', () => {
        const [update] = planTableWrites([a], [a], [], new Map([['a', [0, 2]]])).update
        expect(updatedFieldsOf(mapper, update)).toEqual({ position: 0 })
    })

    it('writes the position of a row when nobody knows where it is', () => {
        const [update] = planTableWrites([a], [a], []).update
        expect(updatedFieldsOf(mapper, update)).toEqual({ position: 0 })
    })

    it('inserts every row of a new record at its index', () => {
        expect(planTableWrites([], [a, b], [])).toEqual({
            insert: [
                { row: a, position: 0 },
                { row: b, position: 1 },
            ],
            update: [],
            remove: [],
        })
    })

    it('writes nothing when nothing changed', () => {
        expect(planTableWrites([a, b], [{ ...a }, { ...b }], [], inPlace([a, b]))).toEqual({
            insert: [],
            update: [],
            remove: [],
        })
    })

    it('updates a row whose cell or index changed, and removes a dropped row', () => {
        const edited = { ...c, item: 'C2' }
        expect(planTableWrites([a, b, c], [edited, a], [], inPlace([a, b, c]))).toEqual({
            insert: [],
            update: [
                {
                    id: 'c',
                    cells: { item: 'C2' },
                    position: 0,
                    before: { row: c, position: 2 },
                },
                { id: 'a', cells: {}, position: 1, before: { row: a, position: 0 } },
            ],
            remove: ['b'],
        })
    })

    it('an update has only the cells that changed, and no position when the row stays', () => {
        const stored = { ...a, qty: 1, note: 'theirs' }
        const edited = { ...stored, qty: 2 }
        expect(planTableWrites([stored], [edited], [], inPlace([a])).update).toEqual([
            { id: 'a', cells: { qty: 2 }, before: { row: stored, position: 0 } },
        ])
    })

    it('treats a cell that went from missing to null as changed', () => {
        const edited = { ...a, qty: null }
        expect(planTableWrites([a], [edited], [], inPlace([a])).update).toHaveLength(1)
    })

    it('ignores computed cells: a stored row without one is not rewritten', () => {
        const stored = { id: 'a', label: 'A', qty: 1, done: null }
        const filled = { ...stored, double: 2 }
        expect(planTableWrites([stored], [filled], columns, inPlace([stored]))).toEqual({
            insert: [],
            update: [],
            remove: [],
        })
    })

    it('still writes a row with its computed cell when an editable cell changed', () => {
        const stored = { id: 'a', label: 'A', qty: 1, done: null }
        const edited = { ...stored, qty: 3, double: 6 }
        expect(planTableWrites([stored], [edited], columns, inPlace([stored])).update).toEqual([
            { id: 'a', cells: { qty: 3, double: 6 }, before: { row: stored, position: 0 } },
        ])
    })

    it('a row that only moved carries no computed cell', () => {
        const stored = { id: 'a', label: 'A', qty: 1, done: null }
        const filled = { ...stored, double: 2 }
        const before = [b, stored]
        const plan = planTableWrites(before, [filled, b], columns, inPlace(before))
        expect(plan.update[0]).toEqual({
            id: 'a',
            cells: {},
            position: 0,
            before: { row: stored, position: 1 },
        })
    })
})

describe('updatedFieldsOf', () => {
    const before = { row: { id: 'a', item: 'A' }, position: 1 }

    it('has only the fields that the update changes', () => {
        expect(updatedFieldsOf(mapper, { id: 'a', cells: { item: 'B' }, before })).toEqual({
            item: 'B',
        })
        expect(updatedFieldsOf(mapper, { id: 'a', cells: {}, position: 0, before })).toEqual({
            position: 0,
        })
    })
})
