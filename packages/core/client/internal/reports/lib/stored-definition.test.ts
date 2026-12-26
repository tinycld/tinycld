import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import {
    MOST_DEFINITION_BYTES,
    MOST_DEFINITION_PARTS,
} from '@tinycld/core/shared/internal/reports/limits'
import { describe, expect, it } from 'vitest'
import { problemsFromError } from './builder/errors'
import { definitionText, refuseTooLarge } from './stored-definition'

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

describe('definitionText', () => {
    it('is the same for one definition with its keys in another order', () => {
        const a = spec({
            columns: [{ id: 'n', label: 'N', path: [{ link: 'buyer', field: 'name' }] }],
        })
        const b: ReportSpec = {
            columns: [{ path: [{ field: 'name', link: 'buyer' }], label: 'N', id: 'n' }],
            source: 'widgets.orders',
            version: 4,
            emptyText: undefined,
        }
        expect(definitionText(b)).toBe(definitionText(a))
    })

    it('differs for another order of the items of a list', () => {
        const columns = [
            { id: 'a', label: 'A' },
            { id: 'b', label: 'B' },
        ]
        expect(definitionText(spec({ columns }))).not.toBe(
            definitionText(spec({ columns: [...columns].reverse() }))
        )
    })
})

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
                message:
                    'The definition of a report has at most 10,000 names and values. Remove some of its columns, filters or groups.',
            },
        ])
    })
})
