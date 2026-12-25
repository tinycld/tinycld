// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ButtonGroup, MultiSelectInput, RadioInput, useForm } from '@tinycld/core/client/ui/form'
import { ChecklistField } from '@tinycld/core/client/ui/forms/fields/ChecklistField'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'
import { PreviewViewportToggle } from './PreviewViewport'
import { ChoiceChips } from './rule-parts'

// The `Pressable` of React Native Web presses on Space only for the role of a button. `tests/e2e/web-forms-inputs.spec.ts`
// has the choices that a public form shows.

afterEach(cleanup)

const OPTIONS = [
    { value: 'a', label: 'First' },
    { value: 'b', label: 'Second' },
]
const CHOICES = [
    { id: 'a', label: 'First' },
    { id: 'b', label: 'Second' },
]

/** Presses Space on a choice, and lets it go. False when the page would scroll. */
function pressSpace(element: HTMLElement, isHeld = false) {
    element.focus()
    const isStopped = !fireEvent.keyDown(element, { key: ' ', repeat: isHeld })
    fireEvent.keyUp(element, { key: ' ' })
    return isStopped
}

const space = (name: string, isHeld = false) => pressSpace(screen.getByLabelText(name), isHeld)

const isOn = (name: string) => screen.getByLabelText(name).getAttribute('aria-checked') === 'true'

type Control = ReturnType<typeof useForm<{ choice: string; choices: string[] }>>['control']

function openForm(draw: (control: Control) => ReactNode) {
    const Form = () => {
        const { control } = useForm({ defaultValues: { choice: 'a', choices: ['a'] } })
        return draw(control)
    }
    render(h(Form))
}

const radio = (control: Control, more: object) =>
    h(RadioInput<{ choice: string; choices: string[] }>, {
        control,
        name: 'choice',
        label: 'Choice',
        options: OPTIONS,
        ...more,
    })
const buttons = (control: Control, more: object) =>
    h(ButtonGroup<{ choice: string; choices: string[] }>, {
        control,
        name: 'choice',
        label: 'Choice',
        options: OPTIONS,
        ...more,
    })

describe.each([
    ['the radios of a list', (control: Control, more = {}) => radio(control, more)],
    [
        'the radios of one line',
        (control: Control, more = {}) => radio(control, { layout: 'segmented', ...more }),
    ],
    ['a group of buttons', (control: Control, more = {}) => buttons(control, more)],
])('%s', (_name, draw) => {
    it('chooses with Space, and Space on the chosen one changes nothing', () => {
        openForm(control => draw(control))
        for (let press = 0; press < 2; press++) {
            expect(space('Second')).toBe(true)
            expect([isOn('First'), isOn('Second')]).toEqual([false, true])
        }
    })

    it('does nothing while it is disabled', () => {
        openForm(control => draw(control, { disabled: true }))
        space('Second')
        expect([isOn('First'), isOn('Second')]).toEqual([true, false])
    })
})

it('Space changes a checkbox of a list of choices, one time for each press', () => {
    openForm(control =>
        h(MultiSelectInput<{ choice: string; choices: string[] }>, {
            control,
            name: 'choices',
            label: 'Choices',
            options: OPTIONS,
        })
    )
    expect(space('Second')).toBe(true)
    expect(space('Second', true)).toBe(true)
    expect([isOn('First'), isOn('Second')]).toEqual([true, true])
    space('Second')
    expect(isOn('Second')).toBe(false)
})

it('Space changes no item of a disabled checklist', () => {
    const onChange = vi.fn()
    const value = [{ id: 'i1', text: 'Pack', done: false }]
    const { rerender } = render(h(ChecklistField, { value, onChange, disabled: true }))
    space('Pack')
    expect(onChange).not.toHaveBeenCalled()
    rerender(h(ChecklistField, { value, onChange }))
    expect(space('Pack')).toBe(true)
    expect(onChange.mock.calls).toEqual([[[{ id: 'i1', text: 'Pack', done: true }]]])
})

it.each([
    // A press on a chosen radio can start its value again, such as the day of a date
    { isMultiple: false, toggled: [['b']] },
    { isMultiple: true, toggled: [['a'], ['b']] },
])('Space on the chips of a rule, with isMultiple $isMultiple', ({ isMultiple, toggled }) => {
    const onToggle = vi.fn()
    const chips = { choices: CHOICES, selected: ['a'], onToggle, isMultiple, testID: 'chip' }
    render(h(ChoiceChips, chips))
    for (const id of ['a', 'b']) expect(pressSpace(screen.getByTestId(`chip-${id}`))).toBe(true)
    expect(onToggle.mock.calls).toEqual(toggled)
})

it('Space chooses the width of the preview', () => {
    const onChange = vi.fn()
    render(h(PreviewViewportToggle, { value: 'desktop', onChange, isVisible: true }))
    for (const width of ['desktop', 'phone'])
        expect(pressSpace(screen.getByTestId(`form-preview-${width}`))).toBe(true)
    expect(onChange.mock.calls).toEqual([['phone']])
})
