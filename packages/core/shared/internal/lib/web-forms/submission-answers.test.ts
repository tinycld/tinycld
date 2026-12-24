import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { describe, expect, it } from 'vitest'
import { answersOf, previewKeysOf, previewOf, removedAnswersOf } from './submission-answers'

const page = { page: 'main' }
const definition = definitionSchema.parse({
    version: 1,
    pages: [{ key: 'main', title: 'Main' }],
    fields: [
        { ...page, key: 'name', label: 'Name', kind: 'text' },
        { ...page, key: 'note', label: 'Note', kind: 'textarea' },
        { ...page, key: 'city', label: 'City', kind: 'text' },
        { ...page, key: 'ok', label: 'OK', kind: 'toggle' },
        {
            ...page,
            key: 'role',
            label: 'Role',
            kind: 'select',
            options: [{ value: 'dev', label: 'Developer' }],
        },
        { ...page, key: 'cv', label: 'CV', kind: 'file' },
    ],
})

const texts = (answers: ReturnType<typeof answersOf>) =>
    answers.map(answer => [answer.label, answer.text])

describe('submission answers', () => {
    it('lists each answer in form order, without the files', () => {
        const answers = { name: 'Ada', ok: true, role: 'dev', cv: ['f1'] }

        expect(texts(answersOf(definition, answers, new Set(['f1'])))).toEqual([
            ['Name', 'Ada'],
            ['Note', ''],
            ['City', ''],
            ['OK', 'Yes'],
            ['Role', 'Developer'],
        ])
    })

    it('shows an answer whose choice is gone, and one whose field is a file field now', () => {
        const answers = { role: 'ops', cv: 'On paper' }

        expect(texts(answersOf(definition, answers, new Set()))).toEqual([
            ['Name', ''],
            ['Note', ''],
            ['City', ''],
            ['OK', ''],
            ['Role', 'ops'],
            ['CV', 'On paper'],
        ])
    })

    it('gives the answers of the fields that are gone', () => {
        const answers = { name: 'Ada', old: 'kept', rows: [{ a: 1 }], on: false }

        expect(texts(removedAnswersOf(definition, answers))).toEqual([
            ['old', 'kept'],
            ['rows', '{"a":1}'],
            ['on', 'No'],
        ])
    })

    it('previews the first two text answers that have a text', () => {
        expect(previewKeysOf(definition)).toEqual(['name', 'note', 'city'])
        expect(previewOf(definition, { name: 'Ada', note: ' ', city: 'London' })).toBe(
            'Ada · London'
        )
        expect(previewOf(definition, {})).toBe('')
    })
})
