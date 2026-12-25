// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { setFieldNotes } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { createElement } from 'react'
import { createFormControl } from 'react-hook-form'
import { afterEach, expect, it } from 'vitest'
import { NoteOfCell, OwnNote, type Settings, SettingsInputs } from './input-notes.compiled'

afterEach(cleanup)

const VALUES: Settings = {
    title: 'Mine',
    secret: 'mine',
    about: 'Mine',
    days: 1,
    isOpen: false,
    plan: 'one',
    mode: 'one',
    size: 'one',
    days_off: ['one'],
    color: 'red',
}

const open = (View: typeof SettingsInputs) => {
    const { control } = createFormControl<Settings>({ defaultValues: VALUES }).formControl
    const page = render(createElement(View, { control }))
    const note = (field: keyof Settings, value: unknown) =>
        act(() =>
            setFieldNotes(control, { [field]: { theirs: { value }, cells: {}, goneRows: [] } })
        )
    return { note, count: () => page.container.querySelectorAll('*').length }
}

const CASES: [field: keyof Settings, theirs: unknown, text: string][] = [
    ['title', 'Theirs', 'Another person changed this to Theirs'],
    // The screen hides the own value, so it must not show the other one
    ['secret', 'theirs', 'Another person changed this.'],
    ['about', '', 'Another person cleared this.'],
    ['days', 30, 'Another person changed this to 30'],
    ['isOpen', true, 'Another person changed this to on'],
    ['plan', 'two', 'Another person changed this to Second'],
    ['mode', undefined, 'Another person changed this to No mode'],
    ['size', 'two', 'Another person changed this to Second'],
    ['days_off', ['one', 'two'], 'Another person changed this to First, Second'],
]

it.each(CASES)('the input of %s shows one note, and is tied to it', (field, theirs, text) => {
    const { note, count } = open(SettingsInputs)
    const before = count()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.querySelector('[aria-describedby]')).toBeNull()
    note(field, theirs)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe(text)
    // With a live region too, some screen readers speak it two times
    expect(alert.getAttribute('aria-live')).toBeNull()
    expect(document.querySelectorAll(`[aria-describedby="${alert.id}"]`)).toHaveLength(1)
    expect(count()).toBe(before + 1)
    note(field, VALUES[field])
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.querySelector('[aria-describedby]')).toBeNull()
})

const TEXTS = [
    ['title', 'Title'],
    ['about', 'About'],
] as const

it.each(TEXTS)('the note of %s shows all of a long text on a press', (field, label) => {
    const { note } = open(SettingsInputs)
    const long = 'Thank you.\n'.repeat(20)
    note(field, long)
    const alert = () => screen.getByRole('alert')
    expect(alert().textContent).toHaveLength('Another person changed this to '.length + 61)
    // Two fields can have a long note at the same time
    const all = screen.getByRole('button', { name: `Show all of ${label}` })
    // The name has the state already
    expect(all.getAttribute('aria-expanded')).toBeNull()
    // The alert is read aloud at once, and the button is no part of that
    expect(alert().contains(all)).toBe(false)
    fireEvent.click(all)
    expect(alert().textContent).toBe(`Another person changed this to ${long}`)
    expect(document.querySelectorAll(`[aria-describedby="${alert().id}"]`)).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: `Show less of ${label}` }))
    expect(alert().textContent).toHaveLength('Another person changed this to '.length + 61)
    note(field, 'Short')
    expect(screen.queryByRole('button', { name: /^Show (all|less) of/ })).toBeNull()
})

it('a control that is not of the kit shows its note with the part', () => {
    const { note } = open(SettingsInputs)
    note('color', 'blue')
    expect(screen.getByRole('alert').textContent).toBe('Another person changed this.')
    expect(screen.getByRole('alert').id).toBe('color-note')
})

it.each([
    ['its caller', OwnNote],
    ['the cell of the record form', NoteOfCell],
])('an input shows no note when %s does', (_name, View) => {
    const { note } = open(View)
    note('title', 'Theirs')
    expect(screen.queryByRole('alert')).toBeNull()
})
