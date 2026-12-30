import { FormRefusal } from '@tinycld/core/client/internal/lib/web-forms/form-fetch'
import { sendFile } from '@tinycld/core/client/internal/lib/web-forms/send-file'
import { afterEach, describe, expect, test, vi } from 'vitest'

// The browser does not run here: with no `onProgress`, the transport is the `fetch` of the platform
const answers = vi.fn<typeof fetch>()

const refusal = (status: number, code: string, message: string, errors?: object) =>
    Response.json({ error: { code, message, errors } }, { status, headers: { 'Retry-After': '1' } })

const file = () => new File(['abc'], 'Ünï 1.txt', { type: 'text/plain' })

const send = () =>
    sendFile('https://acme.example/files/cv', file(), { 'X-Form-Client': 'c' }, { field: 'cv' })

const tooSlow = 'Ünï 1.txt is uploading too slowly. Try again on a better connection.'
const slowRefusal = { code: 'too_slow', message: tooSlow, errors: { 'answers.cv': tooSlow } }

/** The connection ends with no answer, `ms` after the start of the request. */
const connectionEndsAfter = (ms: number) => async () => {
    vi.advanceTimersByTime(ms)
    throw new TypeError('failed')
}

afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    answers.mockReset()
})

describe('sendFile', () => {
    test('sends the bytes with the name and the type, and gives the ticket', async () => {
        vi.stubGlobal('fetch', answers)
        answers.mockResolvedValue(Response.json({ ticket: 't1' }))
        await expect(send()).resolves.toEqual({ ticket: 't1' })
        const [url, init] = answers.mock.calls[0] ?? []
        expect(url).toBe('https://acme.example/files/cv')
        expect(init?.method).toBe('POST')
        expect(init?.credentials).toBe('omit')
        const headers = new Headers(init?.headers)
        expect(headers.get('x-file-name')).toBe(encodeURIComponent('Ünï 1.txt'))
        expect(headers.get('content-type')).toBe('text/plain')
        expect(headers.get('x-form-client')).toBe('c')
    })

    test('waits and sends again while the server is busy', async () => {
        vi.useFakeTimers()
        vi.stubGlobal('fetch', answers)
        answers
            .mockResolvedValueOnce(refusal(503, 'busy', 'The server is busy.'))
            .mockResolvedValueOnce(Response.json({ ticket: 't2' }))
        const sent = send()
        await vi.advanceTimersByTimeAsync(1000)
        await expect(sent).resolves.toEqual({ ticket: 't2' })
        expect(answers).toHaveBeenCalledTimes(2)
    })

    test('gives the text of the server after the last busy answer', async () => {
        vi.useFakeTimers()
        vi.stubGlobal('fetch', answers)
        answers.mockImplementation(async () => refusal(503, 'busy', 'The server is busy.'))
        const sent = expect(send()).rejects.toThrow('The server is busy.')
        await vi.advanceTimersByTimeAsync(10_000)
        await sent
        expect(answers).toHaveBeenCalledTimes(3)
    })

    test('does not send again after another refusal, and keeps the errors of the fields', async () => {
        vi.stubGlobal('fetch', answers)
        const errors = { 'answers.cv': 'cv.exe is not an accepted type' }
        answers.mockResolvedValue(refusal(400, 'invalid_file', 'Not accepted', errors))
        const error = await send().catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(FormRefusal)
        expect(error).toMatchObject({ code: 'invalid_file', errors })
        expect(answers).toHaveBeenCalledTimes(1)
    })

    test('says that the server could not be reached when there is no answer', async () => {
        vi.useFakeTimers()
        vi.stubGlobal('fetch', answers)
        answers.mockImplementation(connectionEndsAfter(29_000))
        await expect(send()).rejects.toMatchObject({ name: 'ServerUnreachableError' })
    })

    // The server ends a slow body, and its answer has no text for the visitor
    test('says that the file is too slow for the 408 of the server, at its field', async () => {
        vi.stubGlobal('fetch', answers)
        answers.mockResolvedValue(refusal(408, 'request_timeout', 'the body was too slow'))
        await expect(send()).rejects.toMatchObject(slowRefusal)
        expect(answers).toHaveBeenCalledTimes(1)
    })

    // The browser can see only the end of the connection, when it still sends as the server answers
    // A lost network or a restart of the server ends it in the same way
    test('does not say that the file was slow for sure when the connection ends after 30 s', async () => {
        vi.useFakeTimers()
        vi.stubGlobal('fetch', answers)
        answers.mockImplementation(connectionEndsAfter(30_000))
        const text =
            'The upload of Ünï 1.txt stopped: the connection is too slow or was lost. Try again.'
        await expect(send()).rejects.toMatchObject({
            code: 'upload_stopped',
            message: text,
            errors: { 'answers.cv': text },
        })
    })
})
