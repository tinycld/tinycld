// For the tests of the builder with its real inputs: the panel of one field, over a row that the test holds.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { gizmos } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { createElement } from 'react'
import { EditorInputs, type TestEditor } from './editor-inputs.compiled'

export function openEditor(definition: FormDefinition, firstKey: string) {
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
    return {
        now,
        /** The input of a prop of the field on the screen, such as `maxLength` or `columns.0.maxLength`. */
        inputOf: (prop: string) => {
            const index = now()
                .form.getValues('fields')
                .findIndex(({ key }) => key === fieldKey)
            const found = screen.getByTestId(`fields.${index}.${prop}`)
            const element = found.matches('input') ? found : found.querySelector('input')
            if (!(element instanceof HTMLInputElement)) throw new Error(`no input for ${prop}`)
            return element
        },
        inputs: () => ['Placeholder', 'Description', 'Maximum length'].map(l => input(l).value),
        value: (label: string) => input(label).value,
        type: (label: string, value: string) =>
            fireEvent.change(input(label), { target: { value } }),
        press: (name: string) => fireEvent.click(screen.getByRole('button', { name })),
        choose: (group: string, name: string) => {
            const radios = screen.getByRole('radiogroup', { name: group }).querySelectorAll('*')
            const radio = [...radios].find(
                node => node.getAttribute('role') === 'radio' && node.textContent === name
            )
            if (!radio) throw new Error(`no choice ${name}`)
            fireEvent.click(radio)
        },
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
