import { createFormControl, type FieldErrors, type FieldValues } from 'react-hook-form'
import { describe, expect, it } from 'vitest'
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

const untouched = { isSubmitted: false, attempted: false, hiddenKeys: [], hiddenTables: [] }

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

    it('shows the error of a hidden table that the resolver put at its root', () => {
        const errors = errorsAfter(form =>
            form.setError('name.root', { type: 'custom', message: 'Lines: Qty must be a number' })
        )
        const hidden = { hiddenKeys: ['name'], hiddenTables: ['name'] }
        const shown = submitSummary({ ...untouched, ...hidden, errors }, 'root')
        expect(shown.isEnabled).toBe(true)
        expect(shown.errors.name?.message).toBe('Lines: Qty must be a number')
    })

    it('shows the error of the schema on a hidden table, and not an older one on a hidden field', () => {
        const errors = errorsAfter(form => {
            form.setError('name', { type: 'custom', message: 'Lines: Qty must be a number' })
            form.setError('email', { type: 'custom', message: 'Enter a valid email' })
        })
        const hidden = { hiddenKeys: ['name', 'email'], hiddenTables: ['name'] }
        expect(submitSummary({ ...untouched, ...hidden, errors }, 'root').errors).toEqual({
            name: errors.name,
        })
    })
})
