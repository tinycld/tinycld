import { answerOf, refusalOf } from '@tinycld/core/server/internal/reports/answers'
import { type FailureCode, ReadFailure } from '@tinycld/core/server/internal/reports/engine/read'
import { ReaderRefused } from '@tinycld/core/server/internal/reports/reader-refused'
import { describe, expect, test } from 'vitest'

const SECRET = 'near "widgets": syntax error'

function deep(): number {
    return deep() + 1
}

function stackEnd(): unknown {
    try {
        return deep()
    } catch (error) {
        return error
    }
}

const failure = (code: FailureCode) => new ReadFailure(code, new Error(SECRET))
const coded = (code: string) => Object.assign(new Error(SECRET), { code })

describe('the answer for an error of a run', () => {
    test.each([
        ['a statement that takes too long', failure('too_slow'), 408, 'timeout', false],
        ['a sum that is too large', failure('amount_too_large'), 422, 'amount_too_large', false],
        ['too many rows', failure('too_many_rows'), 400, 'too_many_rows', false],
        ['a statement that fails', failure('failed'), 500, 'server_error', true],
        ['a busy server', coded('server_busy'), 503, 'server_busy', false],
        ['a read that was open too long', coded('read_expired'), 503, 'server_busy', false],
        [
            'a collection of another package',
            coded('collection_not_a_peer'),
            500,
            'server_error',
            true,
        ],
        ['an error with no code', new Error(SECRET), 500, 'server_error', true],
        ['a text', SECRET, 500, 'server_error', true],
        // The limits of a definition stop it before this, so the log gets it
        ['the end of the stack', stackEnd(), 400, 'too_deep', true],
    ])('%s', async (_name, error, status, code, isFault) => {
        const found = refusalOf(error)
        expect(found).toMatchObject({ refusal: { status, code }, isFault })
        const answer = answerOf(found.refusal)
        expect(answer.status).toBe(status)
        expect(await answer.text()).not.toContain('widgets')
    })

    // A client shows the problems of a 400, so a code with no problem gives no reason
    test('too many rows say what to do', async () => {
        const answer = answerOf(refusalOf(failure('too_many_rows')).refusal)
        const message = 'The report reads too many rows. Add a filter or choose a shorter period.'
        expect(await answer.json()).toEqual({
            error: { code: 'too_many_rows', message },
            problems: { spec: { code: 'too_many_rows', message } },
        })
    })

    test('a caller who went away gets no text of the database', async () => {
        const { refusal, isFault } = refusalOf(new Error(SECRET), true)
        expect({ status: refusal.status, isFault }).toEqual({ status: 499, isFault: false })
        expect(await answerOf(refusal).text()).not.toContain('widgets')
    })

    test('a source refuses a reader with 400 to 499 only', () => {
        expect(() => new ReaderRefused(500, 'No')).toThrow('400 to 499')
        expect(() => new ReaderRefused(200, 'No')).toThrow('400 to 499')
    })
})
