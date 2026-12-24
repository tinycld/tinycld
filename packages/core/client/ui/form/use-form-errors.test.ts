// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { createElement } from 'react'
import { createFormControl } from 'react-hook-form'
import { afterEach, expect, test } from 'vitest'
import { type Crew, ErrorsOfHook, ErrorsOfLibrary, ErrorsOfRows } from './use-form-errors.compiled'

afterEach(cleanup)

const server = (message: string) => ({ type: 'server', message })

/** A form after a submit that found no error, as it is when the answer of the server comes. */
async function submitted(View: typeof ErrorsOfHook) {
    const form = createFormControl<Crew>({
        defaultValues: { name: 'A', rows: [{ title: 'B' }] },
    }).formControl
    const { container } = render(createElement(View, { control: form.control }))
    await act(() => form.handleSubmit(() => {})())
    return { form, shown: () => container.textContent }
}

// When this fails, the library gives a new object or the test does not run the compiler
test('compiled code does not show a late error from the state of the library', async () => {
    const { form, shown } = await submitted(ErrorsOfLibrary)
    act(() => form.setError('name', server('Taken')))
    expect(form.getFieldState('name').error?.message).toBe('Taken')
    expect(shown()).toBe('')
})

test('compiled code shows each late error from the hook', async () => {
    const { form, shown } = await submitted(ErrorsOfHook)
    act(() => form.setError('root', server('Refused')))
    expect(shown()).toBe('Refused')
    act(() => form.setError('name', server('Taken')))
    expect(shown()).toBe('Refused, Taken')
    act(() => form.setError('rows.0.title', server('Too long')))
    expect(shown()).toBe('Refused, Taken, Too long')
    act(() => form.clearErrors())
    expect(shown()).toBe('')
})

test('the errors of one path follow that path', async () => {
    const { form, shown } = await submitted(ErrorsOfRows)
    act(() => form.setError('rows.0.title', server('Too long')))
    expect(shown()).toBe('Too long')
})
