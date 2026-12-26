import { FerrobaseError } from '@ferrobase/client'
import {
    type ErrorNotice,
    onErrorNotice,
    showErrorNotice,
} from '@tinycld/core/client/internal/lib/error-notice'
import { markFormGone, markFormLive } from '@tinycld/core/client/internal/lib/gone-forms'
import {
    captureException,
    errorToString,
    extractValidationErrors,
    type FormErrorHandler,
    handleMutationErrorsWithForm,
    logFailure,
    SERVER_UNREACHED_MESSAGE,
    UNKNOWN_OUTCOME_MESSAGE,
} from '@tinycld/core/client/lib/errors'
import { ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { expect, onTestFinished, test, vi } from 'vitest'

const rejected = (reason: string, message: string, field?: string) =>
    new FerrobaseError('rejected', message, undefined, { reason, field })

function setup(options: Partial<FormErrorHandler> = {}) {
    const setError = vi.fn()
    const notices: ErrorNotice[] = []
    onTestFinished(onErrorNotice(notice => notices.push(notice)))
    const handle = handleMutationErrorsWithForm({
        setError,
        getValues: () => ({ title: '', body: '' }),
        ...options,
    })
    return { setError, notices, handle }
}

const errorsOfFields = (errors: Record<string, string>) =>
    Object.assign(new Error('Two fields are wrong'), { errors })

test('the form gets the field of a rejection', () => {
    const { setError, notices, handle } = setup()
    handle(rejected('title_required', 'A note needs a title', 'title'))
    expect(setError).toHaveBeenCalledWith('title', {
        type: 'server',
        message: 'A note needs a title',
    })
    expect(notices).toEqual([])
})

test('a refusal with no field, or of a field that the form does not have, is a message', () => {
    const { setError, notices, handle } = setup({ operation: 'save a note' })
    handle(rejected('limit', 'Only 3 notes a day'))
    handle(rejected('owner_required', 'A note needs an owner', 'owner'))
    expect(setError).not.toHaveBeenCalled()
    expect(notices).toEqual([
        { title: 'Something went wrong', body: 'Only 3 notes a day', operation: 'save a note' },
        { title: 'Something went wrong', body: 'A note needs an owner', operation: 'save a note' },
    ])
})

test('with rootMessage, the root gets only what no field shows', () => {
    const { setError, notices, handle } = setup({ rootMessage: true })
    handle(rejected('title_required', 'A note needs a title', 'title'))
    expect(setError.mock.calls.map(([field]) => field)).toEqual(['title'])

    setError.mockClear()
    handle(errorsOfFields({ title: 'Too long', owner: 'Nobody', team: 'No team' }))
    expect(setError.mock.calls).toEqual([
        ['title', { type: 'server', message: 'Too long' }],
        ['root', { type: 'server', message: 'Nobody No team' }],
    ])

    setError.mockClear()
    handle(rejected('limit', 'Only 3 notes a day'))
    expect(setError.mock.calls).toEqual([
        ['root', { type: 'server', message: 'Only 3 notes a day' }],
    ])
    expect(notices).toEqual([])
})

/** A form whose screen went away before the answer. */
function goneForm(options: Partial<FormErrorHandler> = {}) {
    const form = setup({ ...options, operation: 'save a note' })
    markFormGone(form.setError)
    return form
}

test('a form that is gone gives each refusal as a message', () => {
    const title = 'Something went wrong in the form you left'
    const cases: [unknown, string][] = [
        [
            rejected('title_required', 'A note needs a title', 'title'),
            'Title: A note needs a title',
        ],
        [rejected('limit', 'Only 3 notes a day'), 'Only 3 notes a day'],
        [
            errorsOfFields({ title: 'Too long', due_date: 'Too early', owner: 'Nobody' }),
            'Title: Too long\nDue date: Too early\nNobody',
        ],
        [rejected('wrong_code', 'Not right', 'recoveryCode'), 'Recovery code: Not right'],
        // A sign-in form changes nothing, so the text does not say that a change was not saved
        [new FerrobaseError('offline', 'No connection'), 'The server could not be reached.'],
    ]
    const getValues = () => ({ title: '', due_date: '', recoveryCode: '' })
    for (const rootMessage of [true, false]) {
        const { setError, notices, handle } = goneForm({ rootMessage, getValues })
        for (const [error] of cases) handle(error)
        expect(notices).toEqual(
            cases.map(([, body]) => ({ title, body, operation: 'save a note' }))
        )
        expect(setError).not.toHaveBeenCalled()
    }
})

test('a cancel and the end of a session give no message for a form that is gone', () => {
    const logged = vi.spyOn(console, 'info').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const { setError, notices, handle } = goneForm({ rootMessage: true })
    handle(AbortSignal.abort().reason)
    handle(new FerrobaseError('other_user', ''))
    expect(notices).toEqual([])
    expect(setError).not.toHaveBeenCalled()
})

test('a form that comes back gets its errors again', () => {
    const { setError, notices, handle } = goneForm()
    markFormLive(setError)
    handle(rejected('title_required', 'A note needs a title', 'title'))
    expect(setError).toHaveBeenCalledTimes(1)
    expect(notices).toEqual([])
})

test('a save with no answer of the server says so', () => {
    const errors = [
        new FerrobaseError('offline', 'The connection did not come back'),
        new ServerUnreachableError(new TypeError('Failed to fetch')),
    ]
    for (const error of errors) {
        const root = setup({ rootMessage: true })
        root.handle(error)
        const message = SERVER_UNREACHED_MESSAGE
        expect(root.setError.mock.calls).toEqual([['root', { type: 'server', message }]])
        const plain = setup()
        plain.handle(error)
        expect(plain.notices[0].body).toBe(message)
    }
})

test('a save whose answer got lost says that the change may be saved', () => {
    const lost = new FerrobaseError('unknown_outcome', 'the write timed out')
    const message = UNKNOWN_OUTCOME_MESSAGE
    const root = setup({ rootMessage: true })
    root.handle(lost)
    expect(root.setError.mock.calls).toEqual([['root', { type: 'server', message }]])
    const plain = setup()
    plain.handle(lost)
    expect(plain.notices).toMatchObject([{ body: message }])
    const gone = goneForm({ rootMessage: true })
    gone.handle(lost)
    expect(gone.notices).toMatchObject([{ body: message }])
    expect(gone.setError).not.toHaveBeenCalled()
})

test('the end of the session is no message for the next user', () => {
    const logged = vi.spyOn(console, 'info').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const { setError, notices, handle } = setup({ rootMessage: true })
    for (const code of ['closed', 'signed_out', 'other_user', 'user_changed'])
        handle(new FerrobaseError(code, ''))
    expect(setError).not.toHaveBeenCalled()
    expect(notices).toEqual([])
    expect(logged).toHaveBeenCalledTimes(4)
})

test('a cancel of the user is no failure', () => {
    const lines = (['info', 'warn', 'error'] as const).map(level =>
        vi.spyOn(console, level).mockImplementation(() => {})
    )
    onTestFinished(() => {
        for (const line of lines) line.mockRestore()
    })
    const cancelled = Object.assign(new Error('The upload was cancelled'), { name: 'AbortError' })
    const noProof = new FerrobaseError('reauth_cancelled', 'The user gave no proof')
    for (const error of [cancelled, AbortSignal.abort().reason, noProof]) {
        for (const rootMessage of [true, false]) {
            for (const { setError, notices, handle } of [
                setup({ rootMessage }),
                goneForm({ rootMessage }),
            ]) {
                handle(error)
                expect(setError).not.toHaveBeenCalled()
                expect(notices).toEqual([])
            }
        }
    }
    expect(errorToString(noProof)).toBe('')
    for (const line of lines) expect(line).not.toHaveBeenCalled()
})

test('an error that nobody wrote for the user is a general text, and the log keeps it', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    const defect = new TypeError("undefined is not an object (evaluating 'row.id')")
    const plain = setup({ operation: 'save a note' })
    plain.handle(defect)
    expect(plain.notices.map(({ body }) => body)).toEqual(['An unexpected error occurred'])
    const root = setup({ rootMessage: true })
    root.handle(defect)
    expect(root.setError.mock.calls).toEqual([
        ['root', { type: 'server', message: 'An unexpected error occurred' }],
    ])
    expect(logged.mock.calls.map(([, error]) => error)).toEqual([defect, defect])

    // A text for the user is no defect
    plain.handle(new UserError('Your list is full.'))
    plain.handle(new FerrobaseError('upload_timeout', 'The upload took too long.'))
    expect(plain.notices.slice(1).map(({ body }) => body)).toEqual([
        'Your list is full.',
        'The upload took too long.',
    ])
    expect(logged).toHaveBeenCalledTimes(2)
})

test('the text and the fields of an error', () => {
    expect(errorToString('plain')).toBe('plain')
    expect(errorToString(new UserError('Your list is full.'))).toBe('Your list is full.')
    expect(errorToString(rejected('limit', 'Only 3 notes a day'))).toBe('Only 3 notes a day')
    expect(errorToString(new Error('boom'))).toBe('An unexpected error occurred')
    expect(errorToString({ message: 'boom' })).toBe('An unexpected error occurred')
    expect(errorToString(rejected('limit', ''))).toBe('An unexpected error occurred')
    expect(errorToString(undefined, 'No answer')).toBe('No answer')
    const unreached = [
        new ServerUnreachableError(new TypeError('fetch failed')),
        new FerrobaseError('offline', 'the connection is closed'),
    ]
    for (const error of unreached) {
        expect(errorToString(error, 'No list')).toBe('The server could not be reached.')
    }
    expect(extractValidationErrors(rejected('x', 'Wrong', 'title'))).toEqual({ title: 'Wrong' })
    expect(extractValidationErrors(errorsOfFields({ title: 'Wrong' }))).toEqual({ title: 'Wrong' })
    expect(extractValidationErrors(rejected('x', 'Wrong'))).toBeNull()
    expect(extractValidationErrors(new Error('boom'))).toBeNull()
})

// The message of the server has byte counts and names of settings
test('a write or a read over a bound of the server has a text of the app', () => {
    const textOf = (code: string) => errorToString(new FerrobaseError(code, '268435456 bytes'))
    expect(textOf('write_too_large')).toBe(
        'This change is too large to save in one step. Nothing changed.'
    )
    for (const code of ['too_many_rows', 'result_too_large']) {
        expect(textOf(code)).toBe('There is too much data to show at one time.')
    }
})

test('the log of a refused request has its code and not its text', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    logFailure('test.save', rejected('taken', 'secret@example.com is taken', 'email'))
    const [, error] = logged.mock.calls[0]
    expect(error).toMatchObject({ code: 'rejected', reason: 'taken', field: 'email' })
    // A route can throw a code and a text of its own
    logFailure('test.save', new FerrobaseError('mail_refused', 'No mail for secret@example.com'))
    expect(logged.mock.calls[1][1]).toMatchObject({ code: 'mail_refused' })
    for (const [, shown] of logged.mock.calls) {
        expect(String(shown)).not.toContain('secret@example.com')
    }

    const failure = new Error('boom')
    captureException('test.save', failure)
    expect(logged.mock.calls[2]).toEqual(['[test.save]', failure])
})

test('a refusal during an impersonation is a message, and no error in the log', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const lines = vi.spyOn(console, 'info').mockImplementation(() => {})
    onTestFinished(() => {
        errors.mockRestore()
        lines.mockRestore()
    })
    const error = new FerrobaseError('impersonating', 'Not while you act as another user')
    logFailure('test.save', error)
    expect(errors).not.toHaveBeenCalled()
    expect(lines).toHaveBeenCalledTimes(1)
    const { notices, handle } = setup()
    handle(error)
    expect(notices.map(({ body }) => body)).toEqual(['Not while you act as another user'])
})

test('a failure that no part of the app shows leaves a line in the log', () => {
    const logged = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    showErrorNotice({ title: 'Something went wrong', body: 'private text', operation: 'save' })
    expect(logged).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(logged.mock.calls)).not.toContain('private text')
})
