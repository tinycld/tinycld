import { batchShareAddresses } from '@tinycld/core/client/lib/share-addresses'
import { expect, test } from 'vitest'

/** Requests that end when the test says so. */
function heldServer() {
    const calls: {
        records: string[]
        answer: (urls: (string | null)[]) => void
        fail: () => void
    }[] = []
    const ask = (records: string[]) =>
        new Promise<(string | null)[]>((answer, reject) => {
            calls.push({ records, answer, fail: () => reject(new Error('offline')) })
        })
    return { calls, renew: batchShareAddresses(ask) }
}

const turn = () => new Promise<void>(resolve => setTimeout(resolve))
const addresses = (records: string[]) => records.map(record => `/file/${record}`)

test('files that fail together go in one request, each one time', async () => {
    const { calls, renew } = heldServer()
    const all = Promise.all(['a', 'b', 'a'].map(renew))
    await turn()
    expect(calls.map(({ records }) => records)).toEqual([['a', 'b']])
    calls[0].answer(['/file/a', null])
    expect(await all).toEqual(['/file/a', null, '/file/a'])
})

test('one request runs at a time, and the next one has the files that waited', async () => {
    const { calls, renew } = heldServer()
    const first = renew('a')
    await turn()
    const later = Promise.all([renew('b'), renew('c')])
    await turn()
    expect(calls).toHaveLength(1)
    calls[0].answer(['/file/a'])
    expect(await first).toBe('/file/a')
    await turn()
    expect(calls.map(({ records }) => records)).toEqual([['a'], ['b', 'c']])
    calls[1].answer(['/file/b', '/file/c'])
    expect(await later).toEqual(['/file/b', '/file/c'])
})

test('a request has at most 100 files', async () => {
    const { calls, renew } = heldServer()
    const records = Array.from({ length: 130 }, (_, index) => `${index}`)
    const all = Promise.all(records.map(renew))
    await turn()
    calls[0].answer(addresses(calls[0].records))
    await turn()
    calls[1].answer(addresses(calls[1].records))
    expect(calls.map(({ records }) => records.length)).toEqual([100, 30])
    expect(await all).toEqual(addresses(records))
})

test('an `ask` that throws at once is a failure like the others', async () => {
    let calls = 0
    const renew = batchShareAddresses(() => {
        calls += 1
        if (calls === 1) throw new Error('no session')
        return Promise.resolve(['/file/a'])
    })
    expect(await renew('a')).toBeNull()
    expect(await renew('a')).toBe('/file/a')
})

test('a failure gives null for its files, and the next request goes out', async () => {
    const { calls, renew } = heldServer()
    const failed = renew('a')
    await turn()
    calls[0].fail()
    expect(await failed).toBeNull()
    const next = renew('a')
    await turn()
    calls[1].answer(['/file/a'])
    expect(await next).toBe('/file/a')
})
