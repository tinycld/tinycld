import { createHash } from 'node:crypto'
import { appendFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { solveChallenge } from '@tinycld/core/client/internal/lib/web-forms/pow-solver'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    POW_LIFE_MS,
    type PowChallenge,
    type PowProof,
    STAMP_LIFE_MS,
    STAMP_MIN_AGE_MS,
} from '@tinycld/core/shared/internal/lib/web-forms/proof'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// The checks of a submit, in the engine of the server: the stamp, the proof of work and the origin. No route of the app
// calls them yet, so routes of a copy of the app do.
const PROBE = `
import { routes, tokens } from 'ferrobase:server'
import { makeChallenge, checkProof } from './internal/forms/web/pow'
import { isSameOrigin } from './internal/forms/web/requests'
import { checkStamp, makeStamp } from './internal/forms/web/stamp'

const open = { public: true }
const run = calls => async request => Response.json(await calls(await request.json()))

routes.post('/probe/challenge', run(({ publication }) => makeChallenge(publication)), open)
routes.post('/probe/proof', run(async ({ proof, publication }) => ({
    key: await checkProof(proof, publication),
})), open)
routes.post('/probe/stamp', run(async ({ publication }) => ({ stamp: await makeStamp(publication) })), open)
routes.post('/probe/check-stamp', run(async ({ stamp, publication }) => ({
    result: await checkStamp(stamp, publication),
})), open)
routes.post('/probe/check-new-stamp', run(async ({ publication }) => ({
    result: await checkStamp(await makeStamp(publication), publication),
})), open)
routes.post('/probe/origin', request => Response.json({
    same: isSameOrigin(request),
    host: request.headers.get('host'),
    url: request.url,
}), open)
`

// The clock of the server also runs on in real time. So a check before the end of a life is minutes before it: the time
// limit of the test ends long before the life does
const BEFORE_THE_END = 5 * 60 * 1000

let app: ScratchApp
let server: TestServer

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/server/submit-probe.ts'), PROBE)
    appendFileSync(join(app.dir, 'packages/core/server/index.ts'), "\nimport './submit-probe'\n")
    server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

async function probe(name: string, body: unknown) {
    const response = await server.fetch(`/api/core/probe/${name}`, {
        method: 'POST',
        body: JSON.stringify(body),
    })
    expect(response.status, await response.clone().text()).toBe(200)
    return response.json()
}

const challengeOf = (publication: string): Promise<PowChallenge> =>
    probe('challenge', { publication })

const keyOf = async (proof: unknown, publication = 'one'): Promise<string | null> =>
    (await probe('proof', { proof, publication })).key

const solved = async (publication = 'one') => {
    const challenge = await challengeOf(publication)
    return { challenge, proof: await solveChallenge(challenge) }
}

const stampOf = async (publication: string): Promise<string> =>
    (await probe('stamp', { publication })).stamp

const resultOf = async (stamp: unknown, publication = 'one') =>
    (await probe('check-stamp', { stamp, publication })).result

/** The signed data of a token, which each holder can read. */
function readableParts(token: string) {
    return token
        .split('.')
        .map(part => Buffer.from(part, 'base64url').toString('utf8'))
        .join('\n')
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** The data that `tokens.sign` got: `d` of the JSON claims that the token holds. */
function signedData(token: string): object {
    const claims = /\{"p":.*\}/.exec(readableParts(token))
    return JSON.parse(claims?.[0] ?? 'null').d
}

/** The token with one character of one of its parts changed. */
function forged(token: string) {
    const at = Math.floor(token.length / 2)
    return `${token.slice(0, at)}${token[at] === 'A' ? 'B' : 'A'}${token.slice(at + 1)}`
}

describe('a proof of work', () => {
    test('of a solved challenge gives a key, the same one at each check', async () => {
        const { challenge, proof } = await solved()
        expect(sha256(`${challenge.salt}${proof.number}`)).toBe(challenge.challenge)
        const key = await keyOf(proof)
        expect(key).toBe(challenge.challenge)
        expect(await keyOf(proof)).toBe(key)
        // A JSON text of its own for the same number
        expect(await keyOf({ ...proof, extra: 1 })).toBe(key)
    })

    test('two challenges have two keys', async () => {
        const first = await solved()
        const second = await solved()
        expect(await keyOf(first.proof)).not.toBe(await keyOf(second.proof))
    })

    test('the token does not hold the number', async () => {
        const { challenge, proof } = await solved()
        const readable = readableParts(proof.token)
        expect(readable).toContain(challenge.salt)
        expect(readable).toContain(challenge.challenge)
        expect(readable).not.toContain('number')
        // The number under any name would be a third key
        expect(Object.keys(signedData(proof.token)).sort()).toEqual(['challenge', 'salt'])
        expect(Object.keys(challenge).sort()).toEqual([
            'algorithm',
            'challenge',
            'maxnumber',
            'salt',
            'token',
        ])
    })

    test('the numbers differ and are in the range', async () => {
        const numbers: number[] = []
        for (let i = 0; i < 5; i++) numbers.push((await solved()).proof.number)
        expect(new Set(numbers).size).toBeGreaterThan(1)
        for (const number of numbers) {
            expect(Number.isInteger(number) && number >= 0 && number <= 50_000).toBe(true)
        }
    })

    test('is refused with a wrong number, for another publication or with a changed token', async () => {
        const { proof } = await solved()
        const other = proof.number === 0 ? 1 : proof.number - 1
        expect(await keyOf({ ...proof, number: other })).toBeNull()
        expect(await keyOf(proof, 'two')).toBeNull()
        expect(await keyOf({ ...proof, token: forged(proof.token) })).toBeNull()
    })

    test('a number that is no integer of the range is refused', async () => {
        const { proof } = await solved()
        const { number, token } = proof
        for (const wrong of [-1, 50_001, number + 0.5, String(number), [number], null, {}]) {
            expect(await keyOf({ token, number: wrong }), JSON.stringify(wrong)).toBeNull()
        }
        // JSON has no NaN, so the number is absent
        expect(await keyOf({ token })).toBeNull()
    })

    test('a proof or a token that is no such thing is refused', async () => {
        const stamp = await stampOf('one')
        const wrong: unknown[] = [null, undefined, {}, [], 'text', 7]
        const tokens = ['', 'no token', 'x'.repeat(10_000), 'a\ud800', 7, null, undefined, {}, []]
        for (const token of [...tokens, stamp]) {
            wrong.push({ number: 1, token } as unknown as PowProof)
        }
        for (const proof of wrong) expect(await keyOf(proof), JSON.stringify(proof)).toBeNull()
    })

    test('is refused after 10 minutes', async () => {
        const { proof } = await solved()
        await server.clock.advance(POW_LIFE_MS - BEFORE_THE_END)
        expect(await keyOf(proof)).not.toBeNull()
        await server.clock.advance(BEFORE_THE_END)
        expect(await keyOf(proof)).toBeNull()
    })
})

describe('a stamp', () => {
    test('is too fast before 3 s, good until 2 h, and then invalid', async () => {
        // One request, so that no slow machine lets 3 s go by between the stamp and its check
        expect(await probe('check-new-stamp', { publication: 'one' })).toEqual({
            result: 'too_fast',
        })
        const stamp = await stampOf('one')
        await server.clock.advance(STAMP_MIN_AGE_MS)
        expect(await resultOf(stamp)).toBe('ok')
        await server.clock.advance(STAMP_LIFE_MS - BEFORE_THE_END)
        expect(await resultOf(stamp)).toBe('ok')
        await server.clock.advance(BEFORE_THE_END)
        expect(await resultOf(stamp)).toBe('invalid')
    })

    test('of another publication, another purpose or no token is invalid', async () => {
        const stamp = await stampOf('one')
        const { proof } = await solved()
        await server.clock.advance(3_000)
        expect(await resultOf(stamp, 'two')).toBe('invalid')
        expect(await resultOf(forged(stamp))).toBe('invalid')
        const texts = [proof.token, '', 'no token', 'x'.repeat(10_000), 'a\ud800']
        for (const wrong of [...texts, 7, null, undefined, {}, []]) {
            expect(await resultOf(wrong), JSON.stringify(wrong)).toBe('invalid')
        }
    })
})

// `fetch` of Node sets `Host` itself, and this test must send another one
function post(
    headers: Record<string, string>
): Promise<{ same: boolean; host: string; url: string }> {
    return new Promise((resolve, reject) => {
        const url = `${server.url}/api/core/probe/origin`
        const sent = request(url, { method: 'POST', headers }, response => {
            let body = ''
            response.setEncoding('utf8')
            response.on('data', chunk => {
                body += chunk
            })
            response.on('end', () => resolve(JSON.parse(body)))
        })
        sent.on('error', reject)
        sent.end()
    })
}

// The public URL of a test server is the address that it listens on
describe('the origin of a request', () => {
    test('a route gets the Host header with its port, and request.url has the public URL', async () => {
        const { host, url } = await post({})
        expect(host).toBe(new URL(server.url).host)
        expect(url).toBe(`${server.url}/api/core/probe/origin`)
    })

    test('the public URL and the address of the request are this server', async () => {
        for (const own of [server.url, server.url.toUpperCase()]) {
            expect(await post({ Origin: own }), own).toMatchObject({ same: true })
        }
        // The public URL alone, for a request that names another host
        expect(await post({ Host: 'forms.example', Origin: server.url })).toMatchObject({
            same: true,
        })
        const named = { Host: 'Forms.Example:81', Origin: 'HTTP://FORMS.EXAMPLE:81' }
        expect(await post(named)).toMatchObject({ same: true })
    })

    test('no Origin, another host or port, and a text that is no URL are refused', async () => {
        const { port } = new URL(server.url)
        expect(await post({})).toMatchObject({ same: false })
        for (const other of [
            'null',
            '',
            'no url',
            'http://other.example',
            `http://other.example:${port}`,
            `http://127.0.0.1:${Number(port) === 65535 ? 1 : Number(port) + 1}`,
            `http://127.0.0.1:${port}.evil.example`,
            `http://127.0.0.1.evil.example:${port}`,
            `http://evil-127.0.0.1:${port}`,
            `ftp://127.0.0.1:${port}`,
            'http://127.0.0.1',
            'https://127.0.0.1',
            'http://127.0.0.1.other.example',
        ]) {
            expect(await post({ Origin: other }), other).toMatchObject({ same: false })
        }
    })
})
