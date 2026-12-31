// A stored definition that the server accepts can be saved again.
import {
    CURRENT_VERSION,
    type ReportSpec,
} from '@tinycld/core/shared/internal/reports/definition/schema'
import { describe, expect, it } from 'vitest'
import { CATALOG, SALES_KEY } from './catalog-fixture'
import { builderSchema, draftFromSpec, specFromDraft } from './draft'

const spec = (changes: Partial<ReportSpec>): ReportSpec => ({
    version: CURRENT_VERSION,
    source: SALES_KEY,
    columns: [
        { id: 'status', label: 'Status', path: [{ field: 'status' }] },
        { id: 'amount', label: 'Amount', path: [{ field: 'amount' }], aggregate: 'sum' },
    ],
    ...changes,
})

const save = (stored: ReportSpec, title = 'T') => {
    const draft = draftFromSpec(stored, { title, description: '' }, CATALOG)
    const read = builderSchema(CATALOG).safeParse(draft)
    return read.success ? specFromDraft(read.data, CATALOG) : read.error.issues[0]?.message
}

describe('a stored definition saves again', () => {
    it('keeps a date range that only the pivot reads', () => {
        const stored = spec({
            params: [{ id: 'period', type: 'dateRange', label: 'Period' }],
            groups: [{ id: 'byStatus', col: 'status' }],
            pivot: { path: [{ field: 'day' }], bucket: 'month', cell: 'amount', range: 'period' },
        })
        expect(save(stored)).toEqual(stored)
    })

    it('keeps a formula on total rows beside a total of the rows shown', () => {
        const stored = spec({
            columns: [
                { id: 'status', label: 'Status', path: [{ field: 'status' }] },
                {
                    id: 'amount',
                    label: 'Amount',
                    path: [{ field: 'amount' }],
                    aggregate: 'sum',
                    total: 'rows',
                    rollup: { value: 1 },
                },
            ],
        })
        expect(save(stored)).toEqual(stored)
    })

    // The server takes an empty list, which matches no row, but a person does not mean that
    it('asks for a choice before it saves a choice condition with none', () => {
        const stored = spec({
            filter: { op: 'in', args: [{ path: [{ field: 'status' }] }, { value: [] }] },
        })
        expect(save(stored)).toMatch(/choose at least one$/)
    })

    it('counts the characters of a title, as the server does', () => {
        expect(save(spec({}), '😀'.repeat(200))).toEqual(spec({}))
        expect(save(spec({}), '😀'.repeat(201))).toBe('Use at most 200 characters')
    })
})
