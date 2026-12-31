import type { TableColumn } from '@tinycld/core/shared/lib/forms/definition'
import { describe, expect, it } from 'vitest'
import { cellNoteText, fieldNoteText, rowNoteText, shortNote } from './live-note-text'

const notes = { cells: {}, goneRows: [] }
const text: TableColumn = {
    key: 'item',
    kind: 'text',
    label: 'Item',
    required: false,
    hidden: false,
}
const size: TableColumn = {
    key: 'size',
    kind: 'select',
    label: 'Size',
    required: false,
    hidden: false,
    options: [{ value: 'l', label: 'Large' }],
}

describe('the text beside a value that another person changed', () => {
    it('names the other value as the control shows it', () => {
        expect(cellNoteText(text, 1, 7)).toBe('Another person changed this to 7')
        expect(cellNoteText(size, 's', 'l')).toBe('Another person changed this to Large')
        expect(cellNoteText(text, 'a', null)).toBe('Another person cleared this.')
        expect(cellNoteText(text, 'a', '')).toBe('Another person cleared this.')
    })

    it('names a person and never gives an id', () => {
        const who: TableColumn = {
            key: 'who',
            kind: 'user',
            label: 'Who',
            required: false,
            hidden: false,
        }
        const names = [{ value: 'u2', label: 'Ada' }]
        expect(cellNoteText(who, 'u1', 'u2', names)).toBe('Another person changed this to Ada')
        expect(
            fieldNoteText('user', { ...notes, theirs: { value: ['u2', 'u3'] } }, [], names)
        ).toBe('Another person changed this to Ada, Unknown person')
        // With no names, such as before a component gives them
        expect(cellNoteText(who, 'u1', 'u2')).toBe('Another person changed this.')
    })

    it('has the whole value, and a short form of a long one', () => {
        const noteOf = (value: string) => cellNoteText(text, 'a', value) ?? ''
        const long = noteOf('x'.repeat(200))
        expect(long).toBe(`Another person changed this to ${'x'.repeat(200)}`)
        expect(shortNote(long)).toBe(`Another person changed this to ${'x'.repeat(60)}…`)
        expect(shortNote(noteOf('x'.repeat(60)))).toBe(noteOf('x'.repeat(60)))
    })

    it('does not name a value that only the host can show', () => {
        expect(cellNoteText({ ...text, component: 'ItemCell' }, 'p1', 'p2')).toBe(
            'Another person changed this.'
        )
        expect(fieldNoteText('user', { ...notes, theirs: { value: 'u2' } }, 'u1')).toBe(
            'Another person changed this.'
        )
    })

    it('is away when the user typed the other value', () => {
        expect(cellNoteText(text, 7, 7)).toBeUndefined()
        expect(cellNoteText(text, '', null)).toBeUndefined()
        expect(fieldNoteText('text', { ...notes, theirs: { value: 'b' } }, 'b')).toBeUndefined()
    })
})

describe('the text of a table', () => {
    const a = { id: 'a', item: 'x', size: 's' }

    it('tells of a line that the user removed and another person changed', () => {
        const changed = { ...notes, cells: { b: { item: 'y' } } }
        const message = 'Another person changed a line that you removed.'
        expect(fieldNoteText('table', changed, [a])).toBe(message)
        expect(fieldNoteText('table', changed, [a, { id: 'b' }])).toBeUndefined()
    })

    it('tells the state of each line that no table of core draws', () => {
        expect(fieldNoteText('checklist', { ...notes, goneRows: ['a'] }, [a])).toBe(
            'Another person removed a line that you changed. A save adds it again.'
        )
        const changed = { ...notes, cells: { a: { item: 'y' } } }
        expect(fieldNoteText('checklist', changed, [a])).toBe(
            'Another person changed a line that you changed.'
        )
    })

    it('tells at the row of a removed line, and of a cell that the table does not draw', () => {
        expect(rowNoteText({ ...notes, goneRows: ['a'] }, a, [text])).toBe(
            'Another person removed this line. A save adds it again.'
        )
        const changed = { ...notes, cells: { a: { size: 'l' } } }
        expect(rowNoteText(changed, a, [text])).toBe('Another person changed this line.')
        expect(rowNoteText(changed, a, [text, size])).toBeUndefined()
        expect(rowNoteText(undefined, a, [text])).toBeUndefined()
    })
})
