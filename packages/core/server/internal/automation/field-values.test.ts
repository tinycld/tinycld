// How much of the long texts of a record one step gets. The numbers of the bound are measured, and
// `long-text.test.ts` has a text on each side of it.

import {
    escapedForUrl,
    type FoundAction,
    filledParams,
} from '@tinycld/core/server/internal/automation/action-params'
import { fieldValues, MAX_STEP_TEXT } from '@tinycld/core/server/internal/automation/field-values'
import { sizeOfRow } from '@tinycld/core/server/internal/automation/memory-cost'
import type { PlannedField } from '@tinycld/core/server/internal/automation/runs'
import { describe, expect, test, vi } from 'vitest'

const START = 100

/** The trigger is gone, so nothing here reads a related record in `db`. */
const OF_ADA = {
    db: {} as Parameters<typeof fieldValues>[0]['db'],
    rule: { id: 'rule', scope: 'org' },
    owner: { id: 'ada' },
    trigger: { ref: 'gadgets:gone' },
} as const

interface Given {
    /** How much of each text the plan has. */
    kept?: number
    /** Texts of the row that the rule may not use. */
    unseen?: Record<string, string>
    /** The row as it is now, when a write changed it. */
    now?: Record<string, string> | null
}

/** The values of a step whose plan has only the start of each text. */
function valuesOf(
    texts: Record<string, string>,
    { kept = START, unseen = {}, now = { ...texts, ...unseen } }: Given = {}
) {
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
    const readRecord = vi.fn(async () => now && { id: 'note', ...now })
    const rowSize = sizeOfRow({ id: 'note', ...texts, ...unseen })
    const step = { ...OF_ADA, fields, rowSize }
    return { values: fieldValues(step, readRecord), readRecord }
}

const lengthsOf = (row: { value: unknown }[]) => row.map(({ value }) => String(value).length)

/** The most characters: each one has two bytes. */
const MOST = MAX_STEP_TEXT / 2

test.each([
    // One other character in the JSON of the action gives two bytes to a Latin one
    ['Latin', 'x'.repeat(MOST), 'x'.repeat(MOST + 1)],
    ['not Latin', '漢'.repeat(MOST), '漢'.repeat(MOST + 1)],
    ['mixed', `${'x'.repeat(MOST - 1)}漢`, `${'x'.repeat(MOST)}漢`],
    // In the JSON of a message each of these has six characters, or two
    ['of control characters', '\u0001'.repeat(MOST / 6), '\u0001'.repeat(MOST / 6 + 1)],
    ['of lines', '\n'.repeat(MOST / 2), '\n'.repeat(MOST / 2 + 1)],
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

describe('the row that the step holds', () => {
    const third = Math.floor(MOST / 3)

    test('counts one time with the texts that the action uses', async () => {
        const texts = { a: 'a'.repeat(third), b: '漢'.repeat(third), c: 'c'.repeat(third) }
        const { values, readRecord } = valuesOf(texts)
        expect(lengthsOf(await values.row())).toEqual([third, third, third])
        // The same answer again, and it costs nothing
        expect(lengthsOf(await values.row())).toEqual([third, third, third])
        expect(readRecord).toHaveBeenCalledTimes(1)
    })

    test.each([
        ['that the action does not use', { other: 'y'.repeat(third) }, {}],
        ['that the rule may not use', {}, { unseen: { other: 'y'.repeat(third) } }],
    ])('counts with a text %s', async (_what, other, given) => {
        const fits = valuesOf({ body: 'x'.repeat(2 * third), ...other }, given)
        expect(await fits.values.text('body')).toHaveLength(2 * third)
        const over = valuesOf({ body: 'x'.repeat(2 * third + 10_000), ...other }, given)
        expect(await over.values.text('body')).toHaveLength(START + 1)
        expect(over.readRecord).not.toHaveBeenCalled()
    })

    test('is not read when it has no room alone, and the action gets the starts', async () => {
        const unseen = { other: 'y'.repeat(MOST + 10_000) }
        const texts = { a: 'a'.repeat(200), b: 'b'.repeat(200) }
        const { values, readRecord } = valuesOf(texts, { unseen })
        expect(lengthsOf(await values.row())).toEqual([START + 1, START + 1])
        expect(await values.text('a')).toHaveLength(START + 1)
        expect(readRecord).not.toHaveBeenCalled()
    })

    test('counts as it is now, when another write made it larger', async () => {
        const body = 'x'.repeat(200)
        const { values } = valuesOf({ body }, { now: { body, other: 'y'.repeat(2 * MOST) } })
        expect(await values.text('body')).toHaveLength(START + 1)
    })

    test('takes no room when it is gone', async () => {
        const { values } = valuesOf({ body: 'x'.repeat(MOST) }, { now: null })
        expect(await values.text('body')).toHaveLength(START + 1)
        const copies = Math.floor(MOST / (START + 1)) - 1
        expect(await values.text('body', { copies })).toHaveLength(START + 1)
    })

    test('has a round size, which does not tell the length of a short secret', () => {
        expect(sizeOfRow({ id: 'note', pin: '1234' })).toBe(0)
        expect(sizeOfRow({ body: 'x'.repeat(100_000), pin: '1234', at: 5 })).toBe(200_000)
    })
})

test('each placeholder makes a copy, and the row does not', async () => {
    const text = 'x'.repeat(MOST / 2)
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
    fieldValues({ ...OF_ADA, fields: [answer(value)], rowSize: 0 }, async () => null)

test('the copies of a value of a function share the bound too', async () => {
    const value = 'x'.repeat(65_536)
    const copies = Math.floor(MOST / value.length)
    expect(await answersOf(value).text('fields.a', { copies })).toBe(value)
    const values = answersOf(value)
    expect(await values.text('fields.a', { copies: copies + 1 })).toBe(`${'x'.repeat(499)}…`)
})

test.each([40, 100])('%i copies of the start of a long text get a short one', async copies => {
    const { values } = valuesOf({ body: 'x'.repeat(MOST) }, { kept: 65_536 })
    expect(await values.text('body', { copies })).toBe(`${'x'.repeat(499)}…`)
})

test('a text counts with its escapes', async () => {
    // The two backslashes of this escape are four characters in JSON
    const value = '*'.repeat(MOST / 4)
    const makeSafe = (text: string) => text.replaceAll('*', '\\\\*')
    const values = answersOf(value)
    expect(await values.text('fields.a', { makeSafe })).toBe(`${'\\\\*'.repeat(499)}…`)
    expect(await answersOf(value).text('fields.a', { copies: 4 })).toBe(value)
})

test('the params of an action share the bound', async () => {
    // Three copies have room, and four do not
    const length = Math.floor(MOST * 0.32)
    const { values } = valuesOf({ body: 'x'.repeat(length) })
    const params = ['a', 'b', 'c', 'd'].map(key => ({ key, label: key, type: 'text' }))
    const action = { id: 'send', params }
    const found = { entry: { parts: { schema: {} } }, action } as unknown as FoundAction
    const given = { a: '{{body}}', b: '漢 {{body}}', c: '{{body}}', d: '{{body}}' }
    const options = { triggerRef: 'gadgets:gone', values, secret: null }
    const filled = await filledParams(found, given, options)
    const lengths = Object.values(filled).map(text => text.length)
    expect(lengths).toEqual([length, length + 2, length, START + 1])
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
