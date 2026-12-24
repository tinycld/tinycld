// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import {
    addField,
    newCustomField,
    removeField,
} from '@tinycld/core/shared/internal/lib/forms/builder'
import { gizmos } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema, type FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor } from '@tinycld/core/shared/lib/forms/host'
import { afterEach, describe, expect, it } from 'vitest'
import { openEditor } from './editor-inputs-kit'

// With the real inputs: a mounted input of react-hook-form gives its first value back for a value that is missing, and a
// definition has no key for a cleared text.

afterEach(cleanup)

const standard = defaultDefinitionFor(gizmos)
const page = standard.pages[0].key
const at = standard.fields.length
const HINTS = { placeholder: 'Old hint', description: 'Old text', maxLength: 5 }

const definitionOf = (nick: object, columnMax: object = {}) =>
    definitionSchema.parse({
        ...standard,
        fields: [
            ...standard.fields,
            { key: 'nick', kind: 'text', page, label: 'Nick', ...nick },
            { key: 'other', kind: 'text', page, label: 'Other' },
            {
                key: 'parts',
                kind: 'table',
                page,
                label: 'Parts',
                columns: [{ key: 'name', kind: 'text', label: 'Name', ...columnMax }],
            },
        ],
    })

const open = (definition: FormDefinition, firstKey = 'nick') => openEditor(definition, firstKey)

it('a text that the user cleared stays empty after a save, and in the next save', async () => {
    const editor = open(definitionOf(HINTS))
    expect(editor.inputs()).toEqual(['Old hint', 'Old text', '5'])
    for (const label of ['Placeholder', 'Description', 'Maximum length']) editor.type(label, '')
    expect(await editor.save()).toEqual(definitionOf({}))
    expect(editor.inputs()).toEqual(['', '', ''])
    expect(editor.now().isDirty).toBe(false)
    editor.type('Label', 'Nickname')
    expect(await editor.save()).toEqual(definitionOf({ label: 'Nickname' }))
    expect(editor.now().isChangedElsewhere).toBe(false)
})

it('Reload takes a text away that another admin took away', async () => {
    const editor = open(definitionOf({ ...HINTS, narrowWidth: 'half' }))
    editor.store(definitionOf({}))
    editor.reload()
    expect(editor.inputs()).toEqual(['', '', ''])
    expect(editor.now().isDirty).toBe(false)
    editor.type('Label', 'Nickname')
    expect(await editor.save()).toEqual(definitionOf({ label: 'Nickname' }))
})

it('Reload with a field of another kind at the same place gives a right definition', async () => {
    const editor = open(definitionOf(HINTS))
    const next = definitionOf({})
    const fields = next.fields.map((field, i) =>
        i === at ? { key: 'nick', kind: 'number', page, label: 'Nick' } : field
    )
    const number = definitionSchema.parse({ ...next, fields })
    editor.store(number)
    editor.reload()
    expect(editor.value('Minimum')).toBe('')
    expect(await editor.save()).toEqual(number)
})

it('the next field on the screen takes no text of the one before', async () => {
    const editor = open(definitionOf(HINTS))
    editor.select('other')
    expect(editor.inputs()).toEqual(['', '', ''])
    expect(await editor.save()).toEqual(definitionOf(HINTS))
})

it('a cleared number of a column stays empty after a save', async () => {
    const editor = open(definitionOf({}, { maxLength: 9 }), 'parts')
    editor.press('Edit column Name')
    expect(editor.value('Maximum length')).toBe('9')
    editor.type('Maximum length', '')
    expect(await editor.save()).toEqual(definitionOf({}))
    expect(editor.value('Maximum length')).toBe('')
    expect(await editor.save()).toEqual(definitionOf({}))
})

it('a field that moves leaves none of its texts at its old place', async () => {
    const editor = open(definitionOf(HINTS))
    const swapped = <F>(def: { fields: F[] }) => {
        const fields = [...def.fields]
        fields.splice(at, 2, fields[at + 1], fields[at])
        return fields
    }
    act(() => editor.now().apply(def => ({ ...def, fields: swapped(def) })))
    expect(editor.inputs()).toEqual(['Old hint', 'Old text', '5'])
    const stored = definitionOf(HINTS)
    expect(await editor.save()).toEqual({ ...stored, fields: swapped(stored) })
})

it('a width that the user cleared stays cleared when the field moves', async () => {
    const editor = open(definitionOf({ narrowWidth: 'half' }))
    editor.choose('On narrow screens', 'Default')
    const swap = <F>(fields: F[]) => fields.toSpliced(at, 2, fields[at + 1], fields[at])
    act(() => editor.now().apply(def => ({ ...def, fields: swap(def.fields) })))
    const stored = definitionOf({})
    expect(await editor.save()).toEqual({ ...stored, fields: swap(stored.fields) })
})

const FULL = { ...HINTS, narrowWidth: 'half' }

/** The definition of `definitionOf`, with its own fields in the order of `keys`. */
const ordered = (definition: FormDefinition, keys: string[]) => {
    const own = keys.flatMap(key => definition.fields.filter(field => field.key === key))
    return { ...definition, fields: [...definition.fields.slice(0, at), ...own] }
}

describe('each field keeps its own texts', () => {
    it('when a field moves down and the user opens the next one', async () => {
        const editor = open(definitionOf(FULL))
        editor.press('Move down')
        editor.select('other')
        expect(editor.inputs()).toEqual(['', '', ''])
        const moved = ordered(definitionOf(FULL), ['other', 'nick', 'parts'])
        expect(await editor.save()).toEqual(moved)
    })

    it('when a field with no texts moves up', async () => {
        const editor = open(definitionOf(FULL), 'other')
        editor.press('Move up')
        expect(editor.inputs()).toEqual(['', '', ''])
        const moved = ordered(definitionOf(FULL), ['other', 'nick', 'parts'])
        expect(await editor.save()).toEqual(moved)
    })

    it('when the user adds a field above', async () => {
        const editor = open(definitionOf(FULL))
        const fresh = newCustomField('text', 'Fresh', page, new Set())
        act(() => editor.now().apply(def => addField(def, fresh, at)))
        editor.select('fresh')
        expect(editor.inputs()).toEqual(['', '', ''])
        const stored = definitionOf(FULL)
        expect(await editor.save()).toEqual({
            ...stored,
            fields: stored.fields.toSpliced(at, 0, fresh),
        })
    })

    it('when the user adds a file field above another one', async () => {
        const doc = { ...newCustomField('file', 'Doc', page, new Set()), accept: ['.pdf'] }
        const stored = definitionSchema.parse({ ...standard, fields: [...standard.fields, doc] })
        const editor = open(stored, 'doc')
        const fresh = newCustomField('file', 'Fresh', page, new Set())
        act(() => editor.now().apply(def => addField(def, fresh, at)))
        editor.select('fresh')
        expect(editor.inputOf('acceptText').value).toBe('')
        expect(await editor.save()).toEqual({
            ...stored,
            fields: stored.fields.toSpliced(at, 0, fresh),
        })
    })

    it('when the user removes the field above', async () => {
        const stored = definitionOf(FULL)
        const zero = newCustomField('text', 'Zero', page, new Set())
        const editor = open({ ...stored, fields: stored.fields.toSpliced(at, 0, zero) }, 'zero')
        act(() => {
            editor.now().applyRemoval(def => removeField(def, 'zero'))
        })
        editor.select('other')
        expect(editor.inputs()).toEqual(['', '', ''])
        expect(await editor.save()).toEqual(stored)
    })

    it('when another admin moved the field and took its texts away', async () => {
        const editor = open(definitionOf(FULL))
        const next = ordered(definitionOf({}), ['other', 'nick', 'parts'])
        editor.store(next)
        editor.reload()
        expect(editor.inputs()).toEqual(['', '', ''])
        expect(editor.now().isDirty).toBe(false)
        expect(await editor.save()).toEqual(next)
    })
})

it('each column keeps its own numbers when one moves', async () => {
    const stored = definitionOf({}, { maxLength: 9 })
    const note = { key: 'note', kind: 'text', label: 'Note', required: false, hidden: false }
    const withColumns = (columns: object[]) =>
        definitionSchema.parse({
            ...stored,
            fields: stored.fields.map(f => (f.kind === 'table' ? { ...f, columns } : f)),
        })
    const name = { ...note, key: 'name', label: 'Name', maxLength: 9 }
    const editor = open(withColumns([name, note]), 'parts')
    editor.press('Move column Name down')
    editor.press('Edit column Note')
    expect(editor.value('Maximum length')).toBe('')
    expect(await editor.save()).toEqual(withColumns([note, name]))
})

it('a new column takes no number of a column that the user removed', async () => {
    const stored = definitionOf({})
    const note = { key: 'note', kind: 'text', label: 'Note', required: false, hidden: false }
    const withLast = (last: object) =>
        definitionSchema.parse({
            ...stored,
            fields: stored.fields.map(f =>
                f.kind === 'table' ? { ...f, columns: [...f.columns, last] } : f
            ),
        })
    const editor = open(withLast({ ...note, maxLength: 9 }), 'parts')
    editor.press('Edit column Note')
    expect(editor.value('Maximum length')).toBe('9')
    editor.press('Remove column Note')
    editor.press('Remove')
    editor.press('Add column')
    fireEvent.click(screen.getByTestId('form-column-kind-text'))
    const label = screen.getByRole('textbox', { name: 'Name the text column' })
    // The dialog checks a text before its button works
    await act(async () => {
        fireEvent.change(label, { target: { value: 'Fresh' } })
    })
    editor.press('Add')
    await waitFor(() => screen.getByTestId('form-column-fresh'))
    expect(editor.value('Maximum length')).toBe('')
    expect(await editor.save()).toEqual(withLast({ ...note, key: 'fresh', label: 'Fresh' }))
})

it('a half typed number does not go to the next field with the same number', () => {
    const editor = open(definitionOf({ maxLength: 5 }))
    act(() =>
        editor.now().apply(def => ({
            ...def,
            fields: def.fields.map(f => (f.key === 'other' ? { ...f, maxLength: 5 } : f)),
        }))
    )
    editor.type('Maximum length', '05')
    expect(editor.value('Maximum length')).toBe('05')
    editor.select('other')
    expect(editor.value('Maximum length')).toBe('5')
})

it('there is nothing to save after an edit that the user takes back', () => {
    const editor = open(definitionOf({}))
    // Read before the edits: react-hook-form follows only what a render reads
    expect(editor.now().isDirty).toBe(false)
    editor.choose('On narrow screens', 'Default')
    expect(editor.now().isDirty).toBe(false)
    for (const label of ['Placeholder', 'Description', 'Maximum length']) {
        editor.type(label, '7')
        expect(editor.now().isDirty).toBe(true)
        editor.type(label, '')
        expect(editor.now().isDirty, label).toBe(false)
    }
    editor.choose('On narrow screens', 'Half')
    expect(editor.now().isDirty).toBe(true)
    editor.choose('On narrow screens', 'Default')
    expect(editor.now().isDirty).toBe(false)
})
