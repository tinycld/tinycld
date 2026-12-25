import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import {
    MOST_DEFINITION_BYTES,
    MOST_DEFINITION_PARTS,
} from '@tinycld/core/shared/internal/reports/limits'
import { describe, expect, it } from 'vitest'
import { problemsFromError } from './builder/errors'
import { refuseTooLarge } from './stored-definition'

const spec = (changes: Partial<ReportSpec>): ReportSpec => ({
    version: 4,
    source: 'widgets.orders',
    columns: [],
    ...changes,
})

const refusalOf = (definition: ReportSpec) => {
    try {
        refuseTooLarge(definition)
    } catch (error) {
        return problemsFromError(error)
    }
    return []
}

describe('refuseTooLarge', () => {
    it('lets a definition inside the limits go', () => {
        expect(refusalOf(spec({}))).toEqual([])
    })

    it('refuses too many bytes as the server does', () => {
        const emptyText = 'é'.repeat(MOST_DEFINITION_BYTES / 2)
        expect(refusalOf(spec({ emptyText }))).toEqual([
            { path: 'spec', code: '', message: 'The definition of a report has at most 128 KiB.' },
        ])
    })

    it('refuses too many parts as the server does', () => {
        const columns = Array.from({ length: MOST_DEFINITION_PARTS / 4 }, (_, i) => ({
            id: `c${i}`,
            label: '',
        }))
        expect(refusalOf(spec({ columns }))).toEqual([
            {
                path: 'spec',
                code: '',
                message: 'The definition of a report has at most 16,000 parts.',
            },
        ])
    })
})
