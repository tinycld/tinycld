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
function valuesOf(texts: Record<string, string>) {
    const fields = Object.entries(texts).map(
        ([key, text]): PlannedField => ({
            key,
            label: key,
            type: 'text',
            value: text.slice(0, START),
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
    expect(await values.text('body', 3)).toHaveLength(START + 1)
    expect(await values.text('body', 2)).toHaveLength(text.length)
    expect(await values.text('body')).toHaveLength(START + 1)
    expect(lengthsOf(await values.row())).toEqual([text.length])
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
