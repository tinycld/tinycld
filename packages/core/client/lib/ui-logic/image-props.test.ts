import { cacheKeyOf } from '@tinycld/core/client/internal/components/image-props'
import { expect, test } from 'vitest'

const SERVER = 'https://one.example.com'
const ada = { server: SERVER, userId: 'ada' }
const FILE = `${SERVER}/api/files/f1`

test('without a key, a new signature of the address is the same picture', () => {
    const first = cacheKeyOf(ada, `${FILE}?exp=1&sig=secret`)
    expect(first).toBe(cacheKeyOf(ada, `${FILE}?exp=2&sig=other`))
    expect(first).not.toContain('secret')
    // The size of a thumbnail is in the path
    expect(first).not.toBe(cacheKeyOf(ada, `${FILE}/thumb/200x200?exp=1&sig=secret`))
})

test('the query of another server can name the picture, so it stays in the key', () => {
    const others = ['https://pictures.example.org/show', `${SERVER}.example.org/show`]
    for (const address of others) {
        expect(cacheKeyOf(ada, `${address}?id=1`)).not.toBe(cacheKeyOf(ada, `${address}?id=2`))
    }
    const nobody = { server: null, userId: undefined }
    expect(cacheKeyOf(nobody, `${FILE}?id=1`)).not.toBe(cacheKeyOf(nobody, `${FILE}?id=2`))
})

test('a fixed key names another picture for another server and for another user', () => {
    const keys = [
        ada,
        { server: 'https://two.example.com', userId: 'ada' },
        { server: SERVER, userId: 'bob' },
        { server: SERVER, userId: undefined },
    ].map(owner => cacheKeyOf(owner, FILE, 'logo'))
    expect(new Set(keys).size).toBe(4)
    expect(cacheKeyOf(ada, `${FILE}?exp=2`, 'logo')).toBe(keys[0])
})
