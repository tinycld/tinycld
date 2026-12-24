// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { gizmos } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import { definitionSchema, type FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor } from '@tinycld/core/shared/lib/forms/host'
import { createElement } from 'react'
import { afterEach, expect, it } from 'vitest'
import { EditorInputs, type TestEditor } from './editor-inputs.compiled'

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

function open(definition: FormDefinition, firstKey = 'nick') {
    let editor: TestEditor | undefined
    let stored = definition
    let fieldKey = firstKey
    const saved: FormDefinition[] = []
    const save = {
        isPending: false,
        mutateAsync: async (sent: { definition: FormDefinition }) => {
            saved.push(sent.definition)
            stored = sent.definition
        },
    }
    const element = () =>
        createElement(EditorInputs, {
            row: { id: 'f1', host: gizmos.key, name: 'Widget', definition: stored },
            host: gizmos,
            save,
            fieldKey,
            onRender: now => {
                editor = now
            },
        })
    const view = render(element())
    const now = () => {
        if (!editor) throw new Error('nothing was drawn')
        return editor
    }
    const draw = () => act(() => view.rerender(element()))
    const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
    const inputs = () => ['Placeholder', 'Description', 'Maximum length'].map(l => input(l).value)
    return {
        now,
        inputs,
        value: (label: string) => input(label).value,
        type: (label: string, value: string) =>
            fireEvent.change(input(label), { target: { value } }),
        press: (name: string) => fireEvent.click(screen.getByRole('button', { name })),
        save: async () => {
            await act(() => now().save())
            draw()
            const last = saved.at(-1)
            if (!last) throw new Error('nothing was saved')
            return last
        },
        select: (key: string) => {
            fieldKey = key
            draw()
        },
        store: (next: FormDefinition) => {
            stored = next
            draw()
        },
        reload: () => act(() => now().reload()),
    }
}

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
    const narrow = within(screen.getByRole('radiogroup', { name: 'On narrow screens' }))
    fireEvent.click(narrow.getByRole('radio', { name: 'Default' }))
    const swap = <F>(fields: F[]) => fields.toSpliced(at, 2, fields[at + 1], fields[at])
    act(() => editor.now().apply(def => ({ ...def, fields: swap(def.fields) })))
    const stored = definitionOf({})
    expect(await editor.save()).toEqual({ ...stored, fields: swap(stored.fields) })
})
