import {
    CURRENT_VERSION as CURRENT_SPEC_VERSION,
    type ReportSpec,
} from '@tinycld/core/shared/internal/reports/definition/schema'
import { describe, expect, it } from 'vitest'
import { CATALOG, SALES_KEY } from './catalog-fixture'
import {
    draftFromSpec,
    draftIssues,
    WRITE_IN_FIRST,
    WRITE_IN_HIDDEN,
    WRITE_IN_KEY,
    WRITE_IN_TOTAL,
} from './draft'

// bind.go writeIn: the builder refuses what the engine refuses of a write-in column.
const countSheet: ReportSpec = {
    version: CURRENT_SPEC_VERSION,
    source: SALES_KEY,
    columns: [
        { id: 'customer', label: 'Customer', path: [{ field: 'customer' }] },
        { id: 'counted', label: 'Counted', writeIn: true },
    ],
}

const draft = draftFromSpec(countSheet, { title: 'Count', description: '' }, CATALOG)
const messagesAt = (d: typeof draft) =>
    draftIssues(d, CATALOG).map(issue => `${issue.path.join('.')}: ${issue.message}`)

describe('a write-in column in the builder', () => {
    it('reads as a write-in column and passes as it is', () => {
        expect(draft.columns[1]?.kind).toBe('writeIn')
        expect(messagesAt(draft)).toEqual([])
    })

    it('refuses a total, a rollup and hidden', () => {
        const [first, counted] = draft.columns
        if (!first || !counted) throw new Error('expected two columns')
        const edited = {
            ...draft,
            columns: [
                first,
                {
                    ...counted,
                    total: 'rows' as const,
                    rollup: { kind: 'editable' as const, node: { value: 0 } },
                    hidden: true,
                },
            ],
        }
        const messages = messagesAt(edited)
        expect(messages).toContain(`columns.1.total: ${WRITE_IN_TOTAL}`)
        expect(messages).toContain(`columns.1.rollup: ${WRITE_IN_TOTAL}`)
        expect(messages).toContain(`columns.1.hidden: ${WRITE_IN_HIDDEN}`)
    })

    it('refuses it as the first column and as a sort key', () => {
        const [first, counted] = draft.columns
        if (!first || !counted) throw new Error('expected two columns')
        const asFirst = { ...draft, columns: [counted, first] }
        expect(messagesAt(asFirst)).toContain(`columns.0.label: ${WRITE_IN_FIRST}`)
        const sorted = {
            ...draft,
            sort: [
                { kind: 'col' as const, col: 'counted', dir: 'asc' as const, explicitDir: false },
            ],
        }
        expect(messagesAt(sorted)).toContain(`sort.0.col: ${WRITE_IN_KEY}`)
    })

    it('refuses it as the column of a group', () => {
        const grouped = draftFromSpec(
            { ...countSheet, groups: [{ id: 'g', col: 'counted' }] },
            { title: 'Count', description: '' },
            CATALOG
        )
        expect(grouped.groups[0]?.col).toBe('counted')
        expect(messagesAt(grouped)).toContain(`groups.0.col: ${WRITE_IN_KEY}`)
    })
})
