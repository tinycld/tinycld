import {
    isVisitorId,
    newVisitorId,
    visitorName,
} from '@tinycld/core/server/internal/sharing/visitor'
import { expect, test } from 'vitest'

test('a new id has the right form, and is new each time', () => {
    const ids = Array.from({ length: 50 }, newVisitorId)
    for (const id of ids) {
        expect(id).toMatch(/^anon_[A-Za-z0-9]{22}$/)
        expect(isVisitorId(id)).toBe(true)
    }
    expect(new Set(ids).size).toBe(ids.length)
})

test.each([
    '',
    'anon_',
    'nope',
    'anon_!!!',
    `anon_${'a'.repeat(21)}`,
    `anon_${'a'.repeat(23)}`,
    `user_${'a'.repeat(22)}`,
    `anon_${'a'.repeat(21)}-`,
    `anon_${'a'.repeat(21)}é`,
    `anon_${'a'.repeat(22)}\n`,
])('%j is no id of a visitor', text => {
    expect(isVisitorId(text)).toBe(false)
})

// From a run of `DisplayName` of core/server/sharelink/anon.go on `main`: a visitor keeps the name of the old server
test.each([
    [`anon_${'a'.repeat(22)}`, 'Anon Happy Vole'],
    [`anon_${'Zx9'.repeat(7)}Z`, 'Anon Calm Tapir'],
    ['anon_0123456789ABCDEFGHijkl', 'Anon Clever Quokka'],
])('the name of %s is %s', async (id, name) => {
    expect(await visitorName(id)).toBe(name)
})
