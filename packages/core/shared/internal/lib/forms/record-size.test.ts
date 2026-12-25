import { describe, expect, test } from 'vitest'
import { keyFromLabel } from './builder/key'
import type { FormDefinition } from './definition-schema'
import {
    RECORD_FIELDS_MAX_BYTES,
    RECORD_FIELDS_MAX_VALUES,
    type RecordSize,
    recordSizeProblem,
} from './record-size'
import { PROBLEM_BY_KIND, TEXT_DEFAULT_MAX } from './value-problem'

const definition = {
    fields: [{ key: 'notes', kind: 'markdown', label: 'Notes' }],
} as unknown as FormDefinition

const atBytes = (bytes: number) => ({ notes: 'a'.repeat(bytes - '{"notes":""}'.length) })

describe('the size of the custom fields of a record', () => {
    const problemOf = (fields: Record<string, unknown>, more: Partial<RecordSize> = {}) =>
        recordSizeProblem({ definition, fields, stored: null, ...more })

    test('passes at the limit', () => {
        expect(problemOf(atBytes(RECORD_FIELDS_MAX_BYTES))).toBeNull()
    })

    test('one byte more names the field that takes the most', () => {
        const fields = { ...atBytes(RECORD_FIELDS_MAX_BYTES + 1), other: 1 }
        expect(problemOf(fields)).toEqual({
            key: 'notes',
            isShown: true,
            message:
                'The custom fields are too large: 129 KB of at most 128 KB. The most is in "Notes". Make it shorter.',
        })
    })

    test('says what to do about a field that the person cannot see', () => {
        const fields = atBytes(RECORD_FIELDS_MAX_BYTES + 1)
        expect(problemOf(fields, { hidden: new Set(['notes']) })).toMatchObject({
            isShown: false,
            message: expect.stringContaining('"Notes", which a rule of the form hides now.'),
        })
        expect(problemOf({ memo: fields.notes, notes: 'a' })).toMatchObject({
            key: 'memo',
            isShown: false,
            message: expect.stringContaining(
                '"memo", a field that an earlier form of this record had. Open the record with a form that has this field, and make it smaller there. If no form has it, an admin can first add a field with the label "memo" to a form.'
            ),
        })
        // So the text is right: a new field gets its key from its label
        for (const key of ['memo', 'memo_2']) expect(keyFromLabel(key)).toBe(key)
    })

    test('a stored column above a limit can stay and get smaller, and cannot grow', () => {
        const over = RECORD_FIELDS_MAX_BYTES + 100
        const stored = atBytes(over)
        expect(problemOf(stored, { stored })).toBeNull()
        expect(problemOf(atBytes(over - 1), { stored })).toBeNull()
        expect(problemOf(atBytes(over + 1), { stored })).not.toBeNull()
        const rows = (count: number) => ({ notes: Array.from({ length: count }, () => 1) })
        const many = rows(RECORD_FIELDS_MAX_VALUES + 5)
        expect(problemOf(rows(RECORD_FIELDS_MAX_VALUES + 4), { stored: many })).toBeNull()
        expect(problemOf(rows(RECORD_FIELDS_MAX_VALUES + 6), { stored: many })).not.toBeNull()
    })

    test('counts each object, list and scalar', () => {
        // The column, the list and the number are 3 of the values
        const of = (items: number) => ({ notes: Array.from({ length: items }, () => 1), other: 1 })
        expect(problemOf(of(RECORD_FIELDS_MAX_VALUES - 3))).toBeNull()
        expect(problemOf(of(RECORD_FIELDS_MAX_VALUES - 2))).toMatchObject({
            key: 'notes',
            message: expect.stringContaining('3,001 values of at most 3,000'),
        })
    })
})

describe('the length of a text with no maximum length', () => {
    const problem = (value: string, maxLength?: number) =>
        PROBLEM_BY_KIND.textarea({ kind: 'textarea', label: 'Note', maxLength }, value)

    test('is counted by characters', () => {
        expect(problem('😀'.repeat(TEXT_DEFAULT_MAX))).toBeNull()
        const tooLong = 'Note is too long: at most 10,000 characters'
        expect(problem('😀'.repeat(TEXT_DEFAULT_MAX + 1))).toBe(tooLong)
        expect(problem('a'.repeat(TEXT_DEFAULT_MAX + 1))).toBe(tooLong)
        expect(problem('ab', 1)).toBe('Note is too long: at most 1 character')
    })

    test('is not the limit of a markdown text', () => {
        const value = 'a'.repeat(TEXT_DEFAULT_MAX + 1)
        expect(PROBLEM_BY_KIND.markdown({ kind: 'markdown', label: 'Note' }, value)).toBeNull()
    })
})
