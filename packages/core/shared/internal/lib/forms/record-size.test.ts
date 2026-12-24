import { describe, expect, test } from 'vitest'
import type { FormDefinition } from './definition-schema'
import { RECORD_FIELDS_MAX_BYTES, RECORD_FIELDS_MAX_VALUES, recordSizeProblem } from './record-size'
import { PROBLEM_BY_KIND, TEXT_DEFAULT_MAX } from './value-problem'

const definition = {
    fields: [{ key: 'notes', kind: 'markdown', label: 'Notes' }],
} as unknown as FormDefinition

const atBytes = (bytes: number) => ({ notes: 'a'.repeat(bytes - '{"notes":""}'.length) })

describe('the size of the custom fields of a record', () => {
    test('passes at the limit', () => {
        expect(recordSizeProblem(definition, atBytes(RECORD_FIELDS_MAX_BYTES))).toBeNull()
    })

    test('one byte more names the field that takes the most', () => {
        const fields = { ...atBytes(RECORD_FIELDS_MAX_BYTES + 1), other: 1 }
        expect(recordSizeProblem(definition, fields)).toEqual({
            key: 'notes',
            message:
                'The custom fields are too large: 129 KB of at most 128 KB. "Notes" takes the most. Make it shorter.',
        })
    })

    test('counts each object, list and scalar', () => {
        // The column, the list and the number are 3 of the values
        const of = (items: number) => ({ notes: Array.from({ length: items }, () => 1), other: 1 })
        expect(recordSizeProblem(definition, of(RECORD_FIELDS_MAX_VALUES - 3))).toBeNull()
        expect(recordSizeProblem(definition, of(RECORD_FIELDS_MAX_VALUES - 2))).toMatchObject({
            key: 'notes',
            message: expect.stringContaining('7001 values of at most 7000'),
        })
    })
})

describe('the length of a text with no maximum length', () => {
    const problem = (value: string, maxLength?: number) =>
        PROBLEM_BY_KIND.textarea({ kind: 'textarea', label: 'Note', maxLength }, value)

    test('is counted by characters', () => {
        expect(problem('😀'.repeat(TEXT_DEFAULT_MAX))).toBeNull()
        expect(problem('😀'.repeat(TEXT_DEFAULT_MAX + 1))).toBe('Note is too long')
        expect(problem('a'.repeat(TEXT_DEFAULT_MAX + 1))).toBe('Note is too long')
    })

    test('is not the limit of a markdown text', () => {
        const value = 'a'.repeat(TEXT_DEFAULT_MAX + 1)
        expect(PROBLEM_BY_KIND.markdown({ kind: 'markdown', label: 'Note' }, value)).toBeNull()
    })
})
