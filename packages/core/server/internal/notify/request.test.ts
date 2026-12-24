import { addEntries } from '@tinycld/core/server/internal/notify/entries'
import type { NotificationKind } from '@tinycld/core/server/internal/notify/kinds'
import { checkedRequest, notificationId } from '@tinycld/core/server/internal/notify/request'
import { beforeAll, expect, test } from 'vitest'

const kind = { package: 'stub', isMutable: true } as const
const kinds: NotificationKind[] = [
    { ...kind, type: 'stub_shared', access: 'record', canRead: async () => true },
    { ...kind, type: 'stub_ready', access: 'self' },
]
const record = { collection: 'stub/notes', id: 'n1' }
const shared = { type: 'stub_shared', title: 'A note', record }
const ready = { type: 'stub_ready', title: 'Ready' }

beforeAll(() => addEntries('stub', kinds))

test('keeps a good request', () => {
    const request = { ...shared, body: 'Text', path: '/a/stub/n1', details: { count: 2 } }
    expect(checkedRequest('stub', request)).toEqual(request)
    const absent = { body: undefined, path: undefined, record: undefined, details: undefined }
    // A job takes no `undefined`
    expect(checkedRequest('stub', { ...ready, ...absent })).toStrictEqual(ready)
})

test('a kind that needs no record can name one', () => {
    expect(checkedRequest('stub', { ...ready, record })).toEqual({ ...ready, record })
})

test.each([
    ['a type that nobody gave', { ...ready, type: 'stub_other' }, /stub_other/],
    ['a type of another package', { ...ready, type: 'automation' }, /automation/],
    ['a record kind with no record', { ...shared, record: undefined }, /needs a record/],
    ['a record with no id', { ...shared, record: { ...record, id: '' } }, /needs a record/],
    ['a path out of the app', { ...ready, path: 'https://x.example' }, /path/],
    ['a path that is too long', { ...ready, path: `/a/${'x'.repeat(998)}` }, /path/],
    ['a record with a long id', { ...ready, record: { ...record, id: 'x'.repeat(201) } }, /200/],
    [
        'a record with a long collection',
        { ...ready, record: { ...record, collection: 'x'.repeat(201) } },
        /200/,
    ],
    ['an empty title', { ...ready, title: '' }, /title/],
    ['a title of only spaces', { ...ready, title: ' \n' }, /title/],
])('refuses %s', (_name, request, message) => {
    expect(() => checkedRequest('stub', request)).toThrow(message)
})

test('takes a record at its limit', () => {
    const longest = { collection: 'x'.repeat(200), id: 'y'.repeat(200) }
    expect(checkedRequest('stub', { ...ready, record: longest }).record).toEqual(longest)
})

// `{"a":"…"}` has 8 bytes around the text
test.each([
    ['one byte each', 'x', 8184],
    ['three bytes each', '€', 2728],
])('counts the bytes of the details, with characters of %s', (_name, character, most) => {
    const request = (count: number) => ({ ...ready, details: { a: character.repeat(count) } })
    expect(checkedRequest('stub', request(most))).toEqual(request(most))
    expect(() => checkedRequest('stub', request(most + 1))).toThrow(/details.*8192 bytes/)
})

// The text of an error goes to a log
test('no error has the title, the body, the path, the record or the details', () => {
    const secret = { title: 'secret', body: 'secret', path: '/secret' }
    for (const type of ['stub_ready', 'stub_shared', 'stub_other']) {
        expect(() => checkedRequest('stub', { ...secret, type })).toThrow(/^(?!.*secret)/)
    }
    const long = 'secret'.repeat(2000)
    for (const more of [{ record: { collection: long, id: long } }, { details: { a: long } }]) {
        expect(() => checkedRequest('stub', { ...ready, ...more })).toThrow(/^(?!.*secret)/)
    }
})

test('cuts a long title and a long body', () => {
    const long = checkedRequest('stub', {
        ...ready,
        title: 'a'.repeat(300),
        body: 'b'.repeat(2000),
    })
    expect(long.title).toBe(`${'a'.repeat(199)}…`)
    expect(long.body).toBe(`${'b'.repeat(999)}…`)
})

test('the id of a notification is a ULID that each part changes', async () => {
    const ids = await Promise.all([
        notificationId('stub', 'k', 'stub_a', 'u'),
        notificationId('stub', 'k', 'stub_a', 'v'),
        notificationId('stub', 'k', 'stub_b', 'u'),
        notificationId('stub', 'l', 'stub_a', 'u'),
        notificationId('other', 'k', 'stub_a', 'u'),
        notificationId('stub', 'k,stub_a', 'u', ''),
    ])
    expect(new Set(ids).size).toBe(ids.length)
    // An id with a time starts with 7 only after the year 9,000, so no `newId()` has this mark
    for (const id of ids) expect(id).toMatch(/^7[0-9A-HJKMNP-TV-Z]{25}$/)
    expect(await notificationId('stub', 'k', 'stub_a', 'u')).toBe(ids[0])
})
