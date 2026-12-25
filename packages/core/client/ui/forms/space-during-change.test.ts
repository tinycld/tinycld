// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ChoiceChips } from '@tinycld/core/client/internal/components/forms-builder/rule-parts'
import { MultiSelectInput, useForm } from '@tinycld/core/client/ui/form'
import { FieldInput } from '@tinycld/core/client/ui/forms/FieldInput'
import { ChecklistField } from '@tinycld/core/client/ui/forms/fields/ChecklistField'
import { fieldSchema } from '@tinycld/core/shared/internal/lib/forms/definition-schema'
import { widgetHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/widget'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

// The form is live: another person can change it while a key is down. Space acts when the key comes up, and it must not
// put the old value back.

afterEach(cleanup)

const OPTIONS = ['a', 'b', 'c'].map(value => ({ value, label: value }))
const HOST = {
    ...widgetHost,
    package: 'gizmos',
    packageName: 'Gizmos',
    ui: async () => ({ components: {} }),
}

const CHECKBOXES = fieldSchema.parse({
    key: 'choice',
    kind: 'select',
    label: 'Choice',
    page: 'main',
    options: OPTIONS,
    multiple: true,
})

type Form = ReturnType<typeof useForm<FormValues>>

function openForm(draw: (form: Form) => ReactNode, value: unknown) {
    let form: Form | undefined
    const Screen = () => {
        form = useForm<FormValues>({ defaultValues: { choice: value } })
        return draw(form)
    }
    render(h(Screen))
    return {
        value: () => form?.getValues('choice'),
        /** What the change of another person does. */
        change: (next: unknown) => act(() => form?.setValue('choice', next)),
    }
}

function duringSpace(element: HTMLElement, change: () => void) {
    element.focus()
    fireEvent.keyDown(element, { key: ' ' })
    change()
    fireEvent.keyUp(element, { key: ' ' })
}

it('a checklist keeps an item that comes while Space is down', () => {
    const pack = { id: 'i1', text: 'Pack', done: false }
    const load = { id: 'i2', text: 'Load', done: false }
    const onChange = vi.fn()
    const { rerender } = render(h(ChecklistField, { value: [pack], onChange }))
    duringSpace(screen.getByLabelText('Pack'), () =>
        rerender(h(ChecklistField, { value: [pack, load], onChange }))
    )
    expect(onChange.mock.calls).toEqual([[[{ ...pack, done: true }, load]]])
})

it.each([
    [
        'MultiSelectInput',
        ({ control }: Form) =>
            h(MultiSelectInput<FormValues>, {
                control,
                name: 'choice',
                label: 'Choice',
                options: OPTIONS,
            }),
    ],
    [
        'the checkboxes of FieldInput',
        ({ control, getValues }: Form) =>
            h(FieldInput, {
                host: HOST,
                ui: null,
                field: CHECKBOXES,
                control,
                getValues,
                mode: 'create',
            }),
    ],
])('%s keeps a choice that comes while Space is down', (_name, draw) => {
    const form = openForm(draw, ['a'])
    duringSpace(screen.getAllByRole('checkbox')[1], () => form.change(['a', 'c']))
    expect([...(form.value() as string[])].sort()).toEqual(['a', 'b', 'c'])
})

it('Space does not press a radio that is chosen when the key comes up', () => {
    const onToggle = vi.fn()
    const choices = [{ id: 'a', label: 'a' }]
    const chips = { choices, selected: [] as string[], onToggle, testID: 'chip' }
    const { rerender } = render(h(ChoiceChips, chips))
    const chip = screen.getByTestId('chip-a')
    duringSpace(chip, () => rerender(h(ChoiceChips, { ...chips, selected: ['a'] })))
    expect(onToggle).not.toHaveBeenCalled()
    duringSpace(chip, () => rerender(h(ChoiceChips, chips)))
    expect(onToggle.mock.calls).toEqual([['a']])
})
