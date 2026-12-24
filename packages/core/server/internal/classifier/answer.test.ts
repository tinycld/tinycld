import {
    costOf,
    type HttpAnswer,
    readAnswer,
} from '@tinycld/core/server/internal/classifier/answer'
import { isSafeEndpoint } from '@tinycld/core/server/internal/classifier/endpoint'
import { afterEach, describe, expect, test, vi } from 'vitest'

const REPLY = { id: 'c1', label: 'l1', name: 'Reply', assignWhen: 'A question', autoAction: false }
const JUNK = { id: 'c2', label: 'l2', name: 'Junk', assignWhen: 'Spam', autoAction: true }
const LABELS = [REPLY, JUNK]

const http = (body: unknown, values: Partial<HttpAnswer> = {}): HttpAnswer => ({
    status: 200,
    retryAfter: null,
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...values,
})
const answerOf = (label: unknown, more: object = {}) => http({ answers: { label }, ...more })
const good = { choice: 'L1', confidence: 0.92, probabilities: { L0: 0.1, L1: 0.9 } }
const read = (answer: HttpAnswer) => readAnswer(answer, LABELS)

afterEach(() => {
    vi.useRealTimers()
})

describe('a good answer', () => {
    test('gives the option, and the probabilities by name', () => {
        expect(read(answerOf(good, { model: 'jev-1' }))).toEqual({
            label: 'Junk',
            option: JUNK,
            confidence: 0.92,
            probabilities: { Reply: 0.1, Junk: 0.9 },
            argmaxMismatch: false,
            model: 'jev-1',
        })
    })

    test('says when the option does not have the highest probability', () => {
        expect(read(answerOf({ ...good, choice: 'L0' }))).toMatchObject({
            label: 'Reply',
            argmaxMismatch: true,
        })
    })

    test('has the name of the asked model when the answer gives no name of a model', () => {
        const others = ['A text of the record', 'Bearer key', 'a\nb', '<b>', 'x'.repeat(201)]
        for (const model of [undefined, '', 7, ...others]) {
            expect(read(answerOf(good, { model }))).toMatchObject({ model: '~typesafe/jev-latest' })
        }
    })

    test('can have an option with the name of a property of each object', () => {
        const labels = [{ ...REPLY, name: '__proto__' }, JUNK]
        const answer = readAnswer(answerOf(good), labels)
        expect(Object.entries('probabilities' in answer ? answer.probabilities : {})).toEqual([
            ['__proto__', 0.1],
            ['Junk', 0.9],
        ])
    })
})

test.each([
    [{ cost: 0.00002, input_tokens: 5 }, 0.00002],
    [{ cost: 0 }, 0],
    [{ input_tokens: 1_000_000 }, 0.042],
    [{ cost: -1, input_tokens: 1_000_000 }, 0.042],
    [{ cost: '1' }, null],
    [undefined, null],
    [[], null],
])('the cost of the usage %j is %d', (usage, cost) => {
    const found = costOf(answerOf(good, { usage }))
    if (cost === null) expect(found).toBeNull()
    else expect(found).toBeCloseTo(cost, 12)
})

test('an answer that is no JSON, or whose cost is not finite, has no known cost', () => {
    expect(costOf(http('nope'))).toBeNull()
    expect(costOf(http('', { body: null }))).toBeNull()
    expect(costOf(http('{"usage":{"cost":1e999}}'))).toBeNull()
})

describe('a failure', () => {
    test.each([
        [401, { error: 'authentication_failed', pause: 'auth_failed' }],
        [402, { error: 'insufficient_credits', pause: 'no_credits' }],
        [403, { error: 'access_denied', pause: 'access_denied' }],
        [408, { error: 'provider_unavailable', retryAfterMs: 0 }],
        [409, { error: 'provider_unavailable', retryAfterMs: 0 }],
        [425, { error: 'provider_unavailable', retryAfterMs: 0 }],
        [429, { error: 'provider_unavailable', retryAfterMs: 0 }],
        [500, { error: 'provider_unavailable', retryAfterMs: 0 }],
        [503, { error: 'provider_unavailable', retryAfterMs: 0 }],
        [400, { error: 'request_rejected' }],
        [404, { error: 'request_rejected' }],
        [302, { error: 'request_rejected' }],
        [0, { error: 'request_rejected' }],
    ])('of the status %d is %j', (status, failure) => {
        // Also with the body of a good answer
        expect(read({ ...answerOf(good), status })).toEqual(failure)
    })

    test.each<[string, unknown]>([
        ['invalid_json', 'nope'],
        ['invalid_json', '[]'],
        ['invalid_json', ''],
        ['missing_answer', { answers: {} }],
        ['missing_answer', {}],
        ['invalid_choice', { answers: { label: 'Junk' } }],
        ...['L9', 'Junk', '', 'constructor', 1, undefined].map((choice): [string, unknown] => [
            'invalid_choice',
            { answers: { label: { ...good, choice } } },
        ]),
        ...[2, -0.1, '0.9', null, undefined].map((confidence): [string, unknown] => [
            'invalid_confidence',
            { answers: { label: { ...good, confidence } } },
        ]),
        ...[
            { L0: 1 },
            { L0: 0.5, L1: 0.4, L7: 0.1 },
            { L0: 0.5, L1: 0.2 },
            { L0: 1.5, L1: -0.5 },
            { L0: '0.1', L1: 0.9 },
            { L0: 0.1, L7: 0.9 },
            [0.1, 0.9],
            undefined,
        ].map((probabilities): [string, unknown] => [
            'invalid_probabilities',
            { answers: { label: { ...good, probabilities } } },
        ]),
    ])('is %s for %j', (error, body) => {
        expect(read(http(body))).toEqual({ error })
    })

    test('waits as long as the provider says, at most 10 s', () => {
        vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) })
        for (const [retryAfter, retryAfterMs] of [
            ['3', 3_000],
            ['900', 10_000],
            ['9'.repeat(400), 10_000],
            ['Thu, 01 Jan 2026 00:00:04 GMT', 4_000],
            ['Thu, 01 Jan 2026 01:00:00 GMT', 10_000],
            ['Wed, 31 Dec 2025 00:00:00 GMT', 0],
            ['soon', 0],
        ] as const) {
            expect(read(http('', { status: 429, retryAfter })), retryAfter).toEqual({
                error: 'provider_unavailable',
                retryAfterMs,
            })
        }
    })
})

test.each([
    ['https://openrouter.ai/api/alpha/decisions', true],
    ['http://127.0.0.1:8080/x', true],
    ['http://localhost/x', true],
    ['http://[::1]:80/x', true],
    ['http://openrouter.ai/x', false],
    ['http://127.0.0.1.example.org/x', false],
    ['http://localhost.example.org/x', false],
    ['http://10.0.0.1/x', false],
    ['https://name:word@openrouter.ai/x', false],
    ['ftp://127.0.0.1/x', false],
    ['openrouter.ai', false],
    ['', false],
])('the key may go to %s: %s', (address, isSafe) => {
    expect(isSafeEndpoint(address)).toBe(isSafe)
})
