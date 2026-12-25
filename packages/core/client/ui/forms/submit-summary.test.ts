import type { FormField } from '@tinycld/core/shared/lib/forms/definition'
import { createFormControl, type FieldErrors, type FieldValues } from 'react-hook-form'
import { describe, expect, it } from 'vitest'
import { showHiddenErrors } from './hidden-errors'
import { submitSummary } from './submit-summary'

type Form = ReturnType<typeof createFormControl<FieldValues>>

/**
 * The errors a real form holds after `set` runs. react-hook-form's type for
 * `errors.root` cannot be written as a literal, so the test builds it the way
 * a refusal does, with setError.
 */
function errorsAfter(set: (form: Form) => void): FieldErrors {
    const form = createFormControl<FieldValues>({ defaultValues: { name: '', email: '' } })
    let errors: FieldErrors = {}
    const stop = form.subscribe({
        formState: { errors: true },
        callback: state => {
            errors = { ...(state.errors ?? {}) }
        },
    })
    set(form)
    stop()
    return errors
}

const setFieldErrors = (form: Form) => {
    form.setError('name', { type: 'too_small', message: 'Name is required' })
    form.setError('email', { type: 'invalid_format', message: 'Enter a valid email' })
}
const setRootError = (form: Form) =>
    form.setError('root', {
        type: 'server',
        message: 'This record has sub-records, so it cannot be deleted.',
    })

const fieldErrors = errorsAfter(setFieldErrors)
const rootError = errorsAfter(setRootError)
const both = errorsAfter(form => {
    setFieldErrors(form)
    setRootError(form)
})

describe('the error fixtures', () => {
    it('hold the field and root errors the form was given', () => {
        expect(Object.keys(both).sort()).toEqual(['email', 'name', 'root'])
        expect(Object.keys(fieldErrors).sort()).toEqual(['email', 'name'])
        expect(rootError.root?.message).toBe(
            'This record has sub-records, so it cannot be deleted.'
        )
    })
})

const untouched = { isSubmitted: false, attempted: false, hiddenKeys: [] }

describe('the title of the summary', () => {
    it.each(['all', 'root'] as const)('is not above a refusal of the whole form (%s)', summary => {
        const state = { ...untouched, isSubmitted: true, errors: rootError }
        expect(submitSummary(state, summary).title).toBeNull()
    })
    it('is above the errors of fields, also beside a refusal of the whole form', () => {
        for (const errors of [fieldErrors, both]) {
            const state = { ...untouched, isSubmitted: true, errors }
            expect(submitSummary(state, 'all').title).toBeUndefined()
        }
    })
})

describe("submitSummary with 'all'", () => {
    it('lists every error once the form was submitted or a step was attempted, as before', () => {
        const shown = { errors: both, isEnabled: true }
        const all = { ...untouched, errors: both }
        expect(submitSummary({ ...all, isSubmitted: true }, 'all')).toEqual(shown)
        expect(submitSummary({ ...all, attempted: true }, 'all')).toEqual(shown)
        expect(submitSummary(all, 'all')).toEqual({ errors: both, isEnabled: false })
    })
})

describe("submitSummary with 'root'", () => {
    it('drops field errors and keeps only the root error', () => {
        const summary = submitSummary({ ...untouched, errors: both, isSubmitted: true }, 'root')
        expect(summary.errors).toEqual({ root: rootError.root })
        expect(summary.isEnabled).toBe(true)
    })

    it('shows a root error that no submit marked, as an edit save leaves it', () => {
        expect(submitSummary({ ...untouched, errors: rootError }, 'root')).toEqual({
            errors: { root: rootError.root },
            isEnabled: true,
            title: null,
        })
    })

    it('stays hidden with only field errors, even after a submit', () => {
        const submitted = { ...untouched, isSubmitted: true, attempted: true }
        expect(submitSummary({ ...submitted, errors: fieldErrors }, 'root')).toEqual({
            errors: {},
            isEnabled: false,
        })
    })

    it("shows the server's error of a hidden field, because no cell shows it", () => {
        const errors = errorsAfter(form => {
            form.setError('name', { type: 'server', message: 'Lines: Qty is required' })
            form.setError('email', { type: 'invalid_format', message: 'Enter a valid email' })
        })
        const hiddenKeys = ['name', 'email']
        expect(submitSummary({ ...untouched, errors, hiddenKeys }, 'root')).toEqual({
            errors: { name: errors.name },
            isEnabled: true,
        })
        // Its cell shows it
        expect(submitSummary({ ...untouched, errors }, 'root').isEnabled).toBe(false)
    })

    it('shows the error of a hidden field that stopped a save, also when a cell has it', () => {
        const label = (key: string) => ({ key, label: key }) as FormField
        const form = createFormControl<FieldValues>({ defaultValues: { lines: [{ qty: 1 }] } })
        form.setError('lines.0.qty', { type: 'custom', message: 'Too many' })
        const seen = () => {
            const errors: FieldErrors = { lines: form.getFieldState('lines').error }
            return submitSummary({ ...untouched, errors, hiddenKeys: ['lines'] }, 'root')
        }
        expect(seen().isEnabled).toBe(false)
        showHiddenErrors(form, [label('lines')], ['lines'])
        expect(seen().errors.lines?.message).toBe('lines: Too many')
        // The next save does not send the field
        showHiddenErrors(form, [label('lines')], ['name'])
        expect(seen().isEnabled).toBe(false)
    })

    it('does not show an older error of the schema on a hidden field, which blocks no save', () => {
        const errors = errorsAfter(form =>
            form.setError('email', { type: 'custom', message: 'Enter a valid email' })
        )
        expect(submitSummary({ ...untouched, hiddenKeys: ['email'], errors }, 'root')).toEqual({
            errors: {},
            isEnabled: false,
        })
    })
})
