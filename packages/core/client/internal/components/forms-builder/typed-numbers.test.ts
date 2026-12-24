// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { gizmos } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor } from '@tinycld/core/shared/lib/forms/host'
import { createElement, Fragment, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ActionEditor } from './ActionEditor'
import { DefaultPicker } from './DefaultPicker'
import { FormulaSettings } from './FormulaSettings'
import { useEditorWithSave } from './use-editor-form'

// A number input of the builder shows what the person typed. When that is no number, a save must refuse it: a rule that
// got nothing in its place would empty the field of each record.

afterEach(cleanup)

const base = defaultDefinitionFor(gizmos)
const on = { page: 'main' }
const definition = definitionSchema.parse({
    ...base,
    fields: [
        ...base.fields,
        { ...on, key: 'count', kind: 'number', label: 'Count' },
        { ...on, key: 'day', kind: 'date', label: 'Day' },
        {
            ...on,
            key: 'total',
            kind: 'computed',
            label: 'Total',
            expression: { add: [{ var: 'count' }, 1] },
        },
    ],
    defaults: { count: 1, day: { addDays: [{ today: [] }, 7] } },
    rules: [
        {
            key: 'r1',
            when: [{ field: 'count', op: 'not_empty' }],
            actions: [
                { action: 'set_value', field: 'count', value: 4 },
                { action: 'set_value', field: 'day', value: { addDays: [{ today: [] }, 7] } },
            ],
        },
    ],
})
const row = { id: 'f1', host: gizmos.key, name: 'Widget', definition }
const total = definition.fields.length - 1

function open() {
    const saved: FormDefinition[] = []
    const mutateAsync = vi.fn(async (sent: { definition: FormDefinition }) => {
        saved.push(sent.definition)
    })
    let save = async () => false
    let show = (_isOpen: boolean) => {}
    function Editor() {
        const editor = useEditorWithSave(row, gizmos, { mutateAsync, isPending: false })
        save = editor.save
        // A change of tab removes the inputs, and the draft stays
        const [isOpen, setIsOpen] = useState(true)
        show = open => {
            // The acts of the person on another tab can remove the errors of this one
            if (!open) editor.form.clearErrors()
            setIsOpen(open)
        }
        if (!isOpen) return null
        const action = { editor, ruleIndex: 0, onRemove: () => {} }
        return createElement(
            Fragment,
            null,
            createElement(ActionEditor, { ...action, index: 0 }),
            createElement(ActionEditor, { ...action, index: 1 }),
            createElement(DefaultPicker, { editor, fieldKey: 'count', kind: 'number' }),
            createElement(DefaultPicker, { editor, fieldKey: 'day', kind: 'date' }),
            createElement(FormulaSettings, {
                editor,
                name: `fields.${total}.expression`,
                decimalsName: `fields.${total}.decimals`,
                operands: { values: [{ key: 'count', label: 'Count' }], tables: [] },
                valueNoun: 'Field',
                testID: 'formula',
            })
        )
    }
    const client = new QueryClient()
    const page = render(createElement(QueryClientProvider, { client }, createElement(Editor)))
    const input = (testID: string) => page.getByTestId(testID) as HTMLInputElement
    return {
        page,
        saved,
        type: (testID: string, text: string) =>
            act(async () => fireEvent.change(input(testID), { target: { value: text } })),
        shown: (testID: string) => input(testID).value,
        save: () => act(async () => void (await save())),
        leaveAndReturn: async () => {
            await act(async () => show(false))
            await act(async () => show(true))
        },
    }
}

const INPUTS = [
    ['the value of a rule', 'form-action-value-0-0'],
    ['the days of a rule', 'form-action-value-0-1-days'],
    ['a default', 'form-default-value'],
    ['the days of a default', 'form-default-days'],
    ['a formula', 'formula-1-number'],
] as const

describe.each(INPUTS)('%s', (_name, testID) => {
    const wrong = ['abc', '12,5', '1,2,3', '12kg', '0x10', '-']
    const message = /(Enter a (whole )?number|must be a number)$/
    it.each(wrong)('refuses "%s" and shows it', async text => {
        const editor = open()
        await editor.type(testID, text)
        expect(editor.shown(testID)).toBe(text)
        await editor.save()
        expect(editor.saved).toEqual([])
        expect(editor.page.queryByText(message)).not.toBeNull()
        expect(editor.shown(testID)).toBe(text)
        await editor.type(testID, '3')
        await editor.save()
        expect(editor.saved).toHaveLength(1)
    })

    it('says that a text is wrong when the person comes back to its tab', async () => {
        const editor = open()
        await editor.type(testID, '12kg')
        await editor.leaveAndReturn()
        // An input that has only a number in the draft is empty now, so a message must say why the save fails
        if (editor.shown(testID) !== '12kg')
            expect(editor.page.queryAllByText(message)).toHaveLength(1)
        await editor.save()
        expect(editor.saved).toEqual([])
        expect(editor.page.queryAllByText(message)).toHaveLength(1)
        await editor.type(testID, '3')
        expect(editor.shown(testID)).toBe('3')
        await editor.save()
        expect(editor.saved).toHaveLength(1)
    })
})

it('saves the typed numbers as numbers', async () => {
    const editor = open()
    await editor.type('form-action-value-0-0', '1.5')
    await editor.type('form-action-value-0-1-days', '-2')
    await editor.type('form-default-value', '2.0')
    await editor.type('form-default-days', '3')
    await editor.type('formula-1-number', '1,234.5')
    expect(editor.shown('form-default-value')).toBe('2.0')
    await editor.save()
    const [{ rules, defaults, fields }] = editor.saved
    expect(rules[0].actions).toMatchObject([
        { value: 1.5 },
        { value: { addDays: [{ today: [] }, -2] } },
    ])
    expect(defaults).toEqual({ count: 2, day: { addDays: [{ today: [] }, 3] } })
    expect(fields[total]).toMatchObject({ expression: { add: [{ var: 'count' }, 1234.5] } })
})

it('an empty text is no value, no default and 0', async () => {
    const editor = open()
    for (const [, testID] of INPUTS) await editor.type(testID, '')
    await editor.save()
    const [{ rules, defaults, fields }] = editor.saved
    expect(rules[0].actions).toMatchObject([
        { value: null },
        { value: { addDays: [{ today: [] }, 0] } },
    ])
    expect(defaults).toEqual({ day: { addDays: [{ today: [] }, 0] } })
    expect(fields[total]).toMatchObject({ expression: { add: [{ var: 'count' }, 0] } })
})
