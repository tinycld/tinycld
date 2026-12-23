// @vitest-environment happy-dom

import { FerrobaseError } from '@ferrobase/client'
import { act, renderHook } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useForm } from '@tinycld/core/client/ui/form'
import { StrictMode } from 'react'
import { expect, onTestFinished, test } from 'vitest'

const refusal = new FerrobaseError('rejected', 'This name is taken', undefined, {
    reason: 'taken',
    field: 'name',
})

function renderNameForm(rootMessage: boolean) {
    const notices: ErrorNotice[] = []
    onTestFinished(onErrorNotice(notice => notices.push(notice)))
    const view = renderHook(
        () => {
            const { setError, getValues, formState } = useForm({ defaultValues: { name: 'Crew' } })
            const handle = handleMutationErrorsWithForm({ setError, getValues, rootMessage })
            return { setError, handle, message: formState.errors.name?.message }
        },
        { wrapper: StrictMode }
    )
    return { ...view, notices }
}

for (const rootMessage of [true, false]) {
    // StrictMode runs the cleanup of each effect one time while the form is on the screen
    test(`a form on the screen gets its refusal, with rootMessage ${rootMessage}`, () => {
        const { result, notices } = renderNameForm(rootMessage)
        act(() => result.current.handle(refusal))
        expect(result.current.message).toBe('This name is taken')
        expect(notices).toEqual([])
    })

    test(`the refusal of a form that is gone is a message, with rootMessage ${rootMessage}`, () => {
        const { result, notices, rerender, unmount } = renderNameForm(rootMessage)
        // The one of the save, and not of a later render
        const { handle } = result.current
        rerender()
        unmount()
        handle(refusal)
        expect(notices.map(({ body }) => body)).toEqual(['Name: This name is taken'])
    })
}

test('setError stays the same function, because it is the key of the form', () => {
    const { result, rerender } = renderNameForm(true)
    const { setError } = result.current
    act(() => result.current.handle(refusal))
    rerender()
    expect(result.current.setError).toBe(setError)
})
