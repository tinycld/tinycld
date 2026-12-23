import { FerrobaseError } from '@ferrobase/client'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { markFormGone } from '@tinycld/core/client/internal/lib/gone-forms'
import { noteBatchError } from '@tinycld/core/client/lib/errors'
import { widgetHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/widget'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formErrorHandler, mapHostErrors } from './form-error-handler'

let notices: ErrorNotice[] = []
let stopNotices = () => {}

beforeEach(() => {
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
    // A failure that no field takes is also a line in the log
    vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
    stopNotices()
    vi.restoreAllMocks()
})

/** A refusal of a hook of the server: the reason is its code, and the field is the column or `fields.<key>`. */
const refusal = (reason: string, message: string, field: string) =>
    new FerrobaseError('rejected', message, undefined, { reason, field })

function fakeForm(values: Record<string, unknown>) {
    return { setError: vi.fn(), getValues: () => values }
}

function handle(values: Record<string, unknown>, error: unknown) {
    const form = fakeForm(values)
    formErrorHandler(widgetHost, form)(error)
    return form.setError
}

describe('mapHostErrors', () => {
    it('strips the json column prefix and lifts the form column to the root', () => {
        expect(
            mapHostErrors(widgetHost, {
                'fields.steps': 'Steps is required',
                due: 'Due is required',
                form: 'This form does not belong to this record type.',
            })
        ).toEqual({
            root: 'This form does not belong to this record type.',
            fields: { steps: 'Steps is required', due: 'Due is required' },
        })
    })
})

describe('formErrorHandler', () => {
    it('puts a custom field error on the field', () => {
        const error = refusal('invalid_record', 'Name is required', 'fields.name')
        const setError = handle({ name: '' }, error)
        expect(setError).toHaveBeenCalledWith('name', {
            type: 'server',
            message: 'Name is required',
        })
        expect(notices).toHaveLength(0)
    })

    it('puts a built-in column error and a person error on their fields', () => {
        const column = handle({ name: '' }, refusal('invalid_record', 'Name is too long', 'name'))
        expect(column).toHaveBeenCalledWith('name', expect.anything())
        const person = handle(
            { owner_two: '' },
            refusal('unknown_user', 'Two names a person who is not a user.', 'fields.owner_two')
        )
        expect(person).toHaveBeenCalledWith('owner_two', expect.anything())
    })

    it.each(['unknown_form', 'unreadable_form'])('puts %s on the form root', reason => {
        const setError = handle({ name: 'n' }, refusal(reason, 'Wrong form', 'form'))
        expect(setError).toHaveBeenCalledWith('root', { type: 'server', message: 'Wrong form' })
        expect(notices).toHaveLength(0)
    })

    it.each([
        ['of the form of the record', 'form', 'Wrong form'],
        ['of a custom field', 'fields.name', 'Name: Wrong form'],
    ])('gives a message for an error %s when the user left the form', (_, field, body) => {
        const form = fakeForm({ name: 'n' })
        markFormGone(form.setError)
        formErrorHandler(widgetHost, form)(refusal('unknown_form', 'Wrong form', field))
        expect(form.setError).not.toHaveBeenCalled()
        expect(notices.map(notice => notice.body)).toEqual([body])
    })

    it('gives a message for a key the form does not have', () => {
        const error = refusal('invalid_record', 'Unknown field ghost', 'fields.ghost')
        expect(handle({ name: 'n' }, error)).not.toHaveBeenCalled()
        expect(notices.map(notice => notice.body)).toEqual(['Unknown field ghost'])
    })

    it('gives a message for an error that names no field', () => {
        const setError = handle({ name: 'n' }, new FerrobaseError('offline', 'no socket'))
        expect(setError).not.toHaveBeenCalled()
        expect(notices).toHaveLength(1)
    })

    it('does not put the error of a row of another collection on a field of the form', () => {
        const error = refusal('invalid_record', 'The file needs a name', 'name')
        noteBatchError(error, new Set(['gizmos/files']))
        expect(handle({ name: 'n' }, error)).not.toHaveBeenCalled()
        expect(notices.map(notice => notice.body)).toEqual(['The file needs a name'])
    })

    // `writeBatch` names as owners the collections of the write that have the column of the path (data.test.ts)
    it('puts `fields.name` of an atomic write on `name` when only the host has the column', () => {
        const error = refusal('invalid_record', 'Name is required', 'fields.name')
        noteBatchError(error, new Set([widgetHost.collection]))
        expect(handle({ name: '' }, error)).toHaveBeenCalledWith('name', {
            type: 'server',
            message: 'Name is required',
        })
    })

    it('gives a message for `fields.name` when two collections of the write have `fields`', () => {
        const error = refusal('invalid_record', 'Name is required', 'fields.name')
        noteBatchError(error, new Set([widgetHost.collection, 'gizmos/files']))
        expect(handle({ name: '' }, error)).not.toHaveBeenCalled()
        expect(notices.map(notice => notice.body)).toEqual(['Name is required'])
    })

    it('puts the error of an atomic write on the field when only the collection of the host has it', () => {
        const error = refusal('invalid_record', 'Name is required', 'name')
        noteBatchError(error, new Set([widgetHost.collection]))
        expect(handle({ name: '' }, error)).toHaveBeenCalledWith('name', expect.anything())
    })
})
