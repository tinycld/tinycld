import { pushMessage } from '@tinycld/core/server/internal/notify/push-message'
import { expect, test } from 'vitest'

const row = { id: 'n1', user: 'u1', title: 'A note', body: 'Text', path: '/a/stub/1' }
const bytesOf = (text = '') => new TextEncoder().encode(text).length

test('has the text, and what a tap needs', () => {
    expect(pushMessage(row)).toEqual({
        users: ['u1'],
        title: 'A note',
        body: 'Text',
        tag: 'n1',
        sound: 'default',
        data: { notification_id: 'n1', user: 'u1', path: '/a/stub/1' },
    })
})

test('goes only to the given devices', () => {
    const message = pushMessage(row, ['d1', 'd2'])
    expect(message.devices).toEqual(['d1', 'd2'])
    expect(message).not.toHaveProperty('users')
})

test('leaves out an empty body and an absent path', () => {
    const message = pushMessage({ ...row, body: '', path: null })
    expect(message).not.toHaveProperty('body')
    expect(message.data).toEqual({ notification_id: 'n1', user: 'u1' })
})

// The user can change the row before the push
test('leaves out a path that is no page of the app', () => {
    expect(pushMessage({ ...row, path: 'https://x.example' }).data).not.toHaveProperty('path')
})

test('a title has one line', () => {
    expect(pushMessage({ ...row, title: 'a\nb\tc\r\nd' }).title).toBe('a b c d')
    expect(pushMessage({ ...row, body: 'a\nb' }).body).toBe('a\nb')
})

test('fits the limits of a push service', () => {
    const { title, body } = pushMessage({
        ...row,
        title: '😀'.repeat(200),
        body: '😀'.repeat(1000),
    })
    expect(bytesOf(title)).toBeLessThanOrEqual(256)
    expect(bytesOf(body)).toBeLessThanOrEqual(2048)
    expect(bytesOf(body)).toBeGreaterThan(2000)
})

// The services count the bytes of the JSON, where a quote has two
test('a text with many quotes stays in the limit of the whole message', () => {
    const message = pushMessage({
        ...row,
        title: '"'.repeat(200),
        body: '"'.repeat(2000),
        path: `/a/${'"'.repeat(990)}`,
    })
    expect(message.body?.endsWith('…')).toBe(true)
    expect(bytesOf(JSON.stringify(message))).toBeLessThan(4096)
})
