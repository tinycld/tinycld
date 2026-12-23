import { FerrobaseError } from '@ferrobase/client'
import { describe, expect, it } from 'vitest'
import { mapDefinitionErrors, slugFor } from './use-form-admin'

describe('slugFor', () => {
    it('derives a unique slug', () => {
        expect(slugFor('Bug Report', new Set(['bug_report']))).toBe('bug_report_2')
    })
})

describe('mapDefinitionErrors', () => {
    it('strips the definition prefix and keeps the path', () => {
        const refused = (field: string) =>
            new FerrobaseError('rejected', 'bad value', undefined, { field })
        expect(mapDefinitionErrors(refused('definition.fields.3.key'))).toEqual({
            'fields.3.key': 'bad value',
        })
        expect(mapDefinitionErrors(refused('host'))).toEqual({ host: 'bad value' })
    })
})
