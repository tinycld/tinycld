import { formatDate, formatTime } from '@tinycld/core/shared/lib/format-utils'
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

const sizes = [{ value: 'l', label: 'Large' }]
const rich = definitionSchema.parse({
    version: 1,
    pages: [{ key: 'main', title: 'Main' }],
    fields: [
        {
            ...page,
            key: 'items',
            label: 'Items',
            kind: 'table',
            columns: [
                { key: 'item', label: 'Item', kind: 'text' },
                { key: 'size', label: 'Size', kind: 'select', options: sizes },
                { key: 'due', label: 'Due', kind: 'date' },
            ],
        },
        { ...page, key: 'tasks', label: 'Tasks', kind: 'checklist' },
        { ...page, key: 'day', label: 'Day', kind: 'date' },
        { ...page, key: 'at', label: 'At', kind: 'date', time: true },
        {
            ...page,
            key: 'tags',
            label: 'Tags',
            kind: 'select',
            multiple: true,
            options: [
                { value: 'a', label: 'First' },
                { value: 'b', label: 'Second' },
            ],
        },
    ],
})

const texts = (answers: ReturnType<typeof answersOf>) =>
    answers.map(answer => [answer.label, answer.text])

const cellsOf = (answer: ReturnType<typeof answersOf>[number], index: number) =>
    answer.rows?.cellsAt(index).map(cell => [cell.label, cell.text])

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
        const answers = { name: 'Ada', old: 'kept', map: { a: 1 }, on: false }

        expect(texts(removedAnswersOf(definition, answers, new Set()))).toEqual([
            ['old', 'kept'],
            ['map', '{"a":1}'],
            ['on', 'No'],
        ])
    })

    it('shows each row of a table with the labels of its columns', () => {
        const items = [
            { id: '1', item: 'Nuts', size: 'l', extra: 'x' },
            { id: '2', item: 'Bolts', due: '2026-03-01' },
        ]
        const [table] = answersOf(rich, { items }, new Set())

        expect(table.text).toBe('2 rows')
        expect(cellsOf(table, 0)).toEqual([
            ['Item', 'Nuts'],
            ['Size', 'Large'],
            ['Due', '—'],
            ['extra', 'x'],
        ])
        expect(cellsOf(table, 1)).toEqual([
            ['Item', 'Bolts'],
            ['Size', '—'],
            ['Due', formatDate(new Date(2026, 2, 1).getTime())],
        ])
    })

    it('shows each item of a checklist with its state', () => {
        const tasks = [
            { id: '1', text: 'Buy', done: true },
            { id: '2', text: 'Build', done: false },
        ]
        const [, list] = answersOf(rich, { tasks }, new Set())

        expect(list.text).toBe('2 items')
        expect(cellsOf(list, 0)).toEqual([['Done', 'Buy']])
        expect(cellsOf(list, 1)).toEqual([['Not done', 'Build']])
    })

    it('shows the rows of a table and of a checklist that are gone', () => {
        const gone = {
            old_table: [{ id: '1', part: 'Nut', count: 2 }],
            old_list: [{ id: '1', text: 'Buy', done: true }],
        }
        const [table, list] = removedAnswersOf(definition, gone, new Set())

        expect(cellsOf(table, 0)).toEqual([
            ['part', 'Nut'],
            ['count', '2'],
        ])
        expect(cellsOf(list, 0)).toEqual([['Done', 'Buy']])
    })

    it('shows a date and a time of day as the device writes them, and each choice', () => {
        const answers = { day: '2026-03-01', at: '2026-03-01T14:30', tags: ['a', 'b'] }
        const at = new Date(2026, 2, 1, 14, 30).getTime()

        expect(texts(answersOf(rich, answers, new Set())).slice(2)).toEqual([
            ['Day', formatDate(new Date(2026, 2, 1).getTime())],
            ['At', `${formatDate(at)}, ${formatTime(at)}`],
            ['Tags', 'First, Second'],
        ])
    })

    // A field that was removed and a new one with its label get the same key
    it('shows the rows of an old table as cells when the field is a checklist now', () => {
        const [, list] = answersOf(rich, { tasks: [{ id: '1', part: 'Nut' }] }, new Set())

        expect(list.text).toBe('1 row')
        expect(cellsOf(list, 0)).toEqual([['part', 'Nut']])
    })

    it('shows rows with one more column than an item has as cells, so none is lost', () => {
        const rows = [{ id: '1', text: 'Nut', done: true, count: '2' }]
        const [gone] = removedAnswersOf(definition, { gone: rows }, new Set())

        expect(cellsOf(gone, 0)).toEqual([
            ['text', 'Nut'],
            ['done', 'Yes'],
            ['count', '2'],
        ])
    })

    it('shows the stored text of a day or a time that does not exist', () => {
        for (const day of ['2026-99-99', '2026-02-31', '2026-02-31T10:00', '2026-03-01T99:99']) {
            const answers = answersOf(rich, { day }, new Set())

            expect(answers.find(answer => answer.key === 'day')?.text).toBe(day)
        }
    })

    it('never shows the id of a file as a text', () => {
        const answers = { name: 'f1', gone: ['f1', 'f2'] }
        const files = new Set(['f1', 'f2'])

        expect(answersOf(definition, answers, files).map(answer => answer.key)).not.toContain(
            'name'
        )
        expect(removedAnswersOf(definition, answers, files)).toEqual([])
    })

    it('previews the first two text answers that have a text', () => {
        expect(previewKeysOf(definition)).toEqual(['name', 'note', 'city'])
        expect(previewOf(definition, { name: 'Ada', note: ' ', city: 'London' })).toBe(
            'Ada · London'
        )
        expect(previewOf(definition, {})).toBe('')
    })

    // A key of a field can be the name of a member of each object. `__proto__` and `hasOwnProperty` cannot be keys
    it('takes no answer from a member of each object', () => {
        const named = definitionSchema.parse({
            version: 1,
            pages: [{ key: 'main', title: 'Main' }],
            fields: [{ ...page, key: 'constructor', label: 'Constructor', kind: 'text' }],
        })

        expect(answersOf(named, {}, new Set())).toEqual([
            { key: 'constructor', label: 'Constructor', text: '' },
        ])
        expect(previewOf(named, {})).toBe('')
    })
})
