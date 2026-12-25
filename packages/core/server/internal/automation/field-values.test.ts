// How much of the long texts of a record one step gets. The numbers of the bound are measured, and
// `long-text.test.ts` has a text on each side of it.

import {
    escapedForUrl,
    type FoundAction,
    filledParams,
} from '@tinycld/core/server/internal/automation/action-params'
import { fieldValues, MAX_STEP_TEXT } from '@tinycld/core/server/internal/automation/field-values'
import type { PlannedField } from '@tinycld/core/server/internal/automation/runs'
import { expect, test, vi } from 'vitest'

const START = 100

/** The values of a step whose plan has only the start of each text. */
function valuesOf(texts: Record<string, string>, kept = START) {
    const fields = Object.entries(texts).map(
        ([key, text]): PlannedField => ({
            key,
            label: key,
            type: 'text',
            value: text.slice(0, kept),
            cut: true,
            length: text.length,
        })
    )
    const readRecord = vi.fn(async () => ({ id: 'note', ...texts }))
    const step = { trigger: { ref: 'gadgets:gone' }, owner: { id: 'ada' } as never, fields }
    return { values: fieldValues(step, readRecord), readRecord }
}

const lengthsOf = (row: { value: unknown }[]) => row.map(({ value }) => String(value).length)

const WIDE = MAX_STEP_TEXT / 2

test.each([
    ['Latin', 'x'.repeat(MAX_STEP_TEXT), 'x'.repeat(MAX_STEP_TEXT + 1)],
    ['not Latin', '漢'.repeat(WIDE), '漢'.repeat(WIDE + 1)],
    // One such character gives each other one two bytes
    ['mixed', `${'x'.repeat(WIDE - 1)}漢`, `${'x'.repeat(WIDE)}漢`],
    // In the JSON of a message each of these has six characters, or two
    [
        'of control characters',
        '\u0001'.repeat(MAX_STEP_TEXT / 6),
        '\u0001'.repeat(MAX_STEP_TEXT / 6 + 1),
    ],
    ['of lines', '\n'.repeat(WIDE), '\n'.repeat(WIDE + 1)],
])('a text gets to the action up to the bound, %s', async (_what, fits, isOver) => {
    const { values } = valuesOf({ body: fits })
    expect((await values.text('body')) === fits).toBe(true)
    expect(((await values.all()).body as string) === fits).toBe(true)
    const over = valuesOf({ body: isOver }).values
    const start = `${isOver.slice(0, START)}…`
    expect(await over.text('body')).toBe(start)
    expect(await over.row()).toEqual([{ label: 'body', type: 'text', value: start }])
    expect(await over.all()).toEqual({ body: start })
})

test('the texts of one step share the bound', async () => {
    const half = MAX_STEP_TEXT / 2
    const { values } = valuesOf({
        a: 'a'.repeat(half),
        b: 'b'.repeat(half + 1),
        c: 'c'.repeat(half),
    })
    expect(lengthsOf(await values.row())).toEqual([half, START + 1, half])
    // The same answer again, and it costs nothing
    expect(lengthsOf(await values.row())).toEqual([half, START + 1, half])
})

test('each placeholder makes a copy, and the row does not', async () => {
    const text = 'x'.repeat(MAX_STEP_TEXT / 2)
    const { values } = valuesOf({ body: text })
    expect(await values.text('body', { copies: 2 })).toHaveLength(text.length)
    // There is only the room of the short texts now
    expect(await values.text('body')).toHaveLength(START + 1)
    expect(await values.text('body', { copies: 1000 })).toBe('…')
    expect(lengthsOf(await values.row())).toEqual([text.length])
    const more = valuesOf({ body: text }).values
    expect(await more.text('body', { copies: 3 })).toHaveLength(START + 1)
})

const answer = (value: string): PlannedField => ({
    key: 'fields.a',
    label: 'A',
    type: 'text',
    value,
})
const answersOf = (value: string) =>
    fieldValues(
        {
            trigger: { ref: 'gadgets:gone' },
            owner: { id: 'ada' } as never,
            fields: [answer(value)],
        },
        async () => null
    )

test('the copies of a value of a function share the bound too', async () => {
    const value = 'x'.repeat(65_536)
    const copies = Math.floor(MAX_STEP_TEXT / value.length)
    expect(await answersOf(value).text('fields.a', { copies })).toBe(value)
    const values = answersOf(value)
    expect(await values.text('fields.a', { copies: copies + 1 })).toBe(`${'x'.repeat(499)}…`)
})

test.each([40, 100])('%i copies of the start of a long text get a short one', async copies => {
    const { values } = valuesOf({ body: 'x'.repeat(MAX_STEP_TEXT) }, 65_536)
    expect(await values.text('body', { copies })).toBe(`${'x'.repeat(499)}…`)
})

test('a text counts with its escapes', async () => {
    // The two backslashes of this escape are four characters in JSON
    const value = '*'.repeat(MAX_STEP_TEXT / 4)
    const makeSafe = (text: string) => text.replaceAll('*', '\\\\*')
    const values = answersOf(value)
    expect(await values.text('fields.a', { makeSafe })).toBe(`${'\\\\*'.repeat(499)}…`)
    expect(await answersOf(value).text('fields.a', { copies: 4 })).toBe(value)
})

test.each([
    ['alone, with Latin text beside it', 'Note: {{body}}', true],
    ['beside text that is not Latin', '漢 {{body}}', false],
    ['beside another value, which can be not Latin', '{{title}} {{body}}', false],
])('the largest Latin text in a param, %s', async (_what, text, isFull) => {
    // With room for the title
    const body = 'x'.repeat(MAX_STEP_TEXT - 100)
    const { values } = valuesOf({ title: '漢', body })
    const action = { id: 'send', params: [{ key: 'text', label: 'Text', type: 'text' }] }
    const found = { entry: { parts: { schema: {} } }, action } as unknown as FoundAction
    const options = { triggerRef: 'gadgets:gone', values, secret: null }
    const params = await filledParams(found, { text }, options)
    expect(params.text?.endsWith(isFull ? body : `${'x'.repeat(START)}…`)).toBe(true)
})

test('a text that cannot fit is not read', async () => {
    const { values, readRecord } = valuesOf({ body: 'x'.repeat(MAX_STEP_TEXT + 1) })
    await values.row()
    expect(readRecord).not.toHaveBeenCalled()
})

test('an address gets the start, and the text beside it all of it', async () => {
    const text = 'x'.repeat(START * 2)
    const { values } = valuesOf({ body: text })
    const params = [
        { key: 'url', label: 'Address', type: 'text' },
        { key: 'body', label: 'Text', type: 'text' },
    ]
    const found = { entry: { parts: { schema: {} } }, action: { id: 'send', params } }
    const given = { url: 'https://a.test/?q={{body}}', body: '{{body}}' }
    const escapes = { url: escapedForUrl }
    const options = { triggerRef: 'gadgets:gone', values, secret: null, escapes }
    expect(await filledParams(found as unknown as FoundAction, given, options)).toEqual({
        url: `https://a.test/?q=${'x'.repeat(START)}%E2%80%A6`,
        body: text,
    })
})
