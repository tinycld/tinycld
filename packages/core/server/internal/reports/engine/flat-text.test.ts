import { serverRead } from '@tinycld/core/server/internal/reports/engine/server-read'
import {
    alias,
    field,
    rowsSql,
    sql,
    statement,
    table,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { add } from '@tinycld/core/server/internal/reports/engine/sql/numbers'
import { expect, test } from 'vitest'

type ServerRead = Parameters<typeof serverRead>[0]

/** Makes fragments as the server does: each has a copy of the parts of those in it. The parts get a space between them. */
function countingRead() {
    const partsOf = new Map<unknown, readonly string[]>()
    const seen = { copied: 0, text: '' }
    const made = (parts: readonly string[]) => {
        const fragment = {}
        partsOf.set(fragment, parts)
        return fragment
    }
    const copyOf = (value: unknown) => {
        const parts = partsOf.get(value) ?? [`<${value}>`]
        seen.copied += parts.length
        return parts
    }
    const read = {
        sql: (strings: TemplateStringsArray, ...values: unknown[]) => {
            const isTemplate = Object.isFrozen(strings) && Array.isArray(strings.raw)
            if (!isTemplate || strings.length !== values.length + 1) throw new Error('no template')
            return made(
                strings.flatMap((text, i) => [
                    ...(text ? [text] : []),
                    ...(i < values.length ? copyOf(values[i]) : []),
                ])
            )
        },
        join: (fragments: readonly unknown[], separator: string) =>
            made(
                fragments.flatMap((one, i) => [
                    ...(i > 0 && separator ? [separator] : []),
                    ...copyOf(one),
                ])
            ),
        table: (collection: string) => made([`[${collection}]`]),
        field: (_: string, name: string) => made([name]),
        alias: (name: string) => made([name]),
        all: async (one: unknown) => {
            seen.text = (partsOf.get(one) ?? []).join(' ')
            return []
        },
    }
    return { read: read as unknown as ServerRead, seen }
}

const v = alias('v')
const rows = rowsSql`SELECT ${field('zoo/meals', 'grams')} AS x FROM ${table('zoo/meals')}`

async function writtenFor(select: ReturnType<typeof sql>) {
    const { read, seen } = countingRead()
    await serverRead(read).all(statement([{ name: v, rows }], select), { timeoutMs: 1 })
    return seen
}

test('a statement has the texts, the separators and the values in their order', async () => {
    const list = sql.join([sql`${v}.x`, sql`${2}`, sql`${null}`], ', ')
    const { text } = await writtenFor(sql`SELECT max(${list}) FROM ${v}`)
    expect(text.replace(/ +/g, ' ')).toBe(
        'WITH v AS MATERIALIZED ( SELECT grams AS x FROM [zoo/meals] LIMIT -1) SELECT max( v .x , <2> , <null> ) FROM v'
    )
})

test('the texts of two templates never make a comment together', async () => {
    const { text } = await writtenFor(sql`SELECT -${sql`-${1}`} FROM ${v}`)
    expect(text).toContain('SELECT - - <1>')
})

test('a statement with more values than one call takes is whole', async () => {
    const values = Array.from({ length: 12_000 }, (_, i) => sql`${i}`)
    const { text } = await writtenFor(sql`SELECT max(${sql.join(values, ', ')}) FROM ${v}`)
    const list = Array.from({ length: 12_000 }, (_, i) => `<${i}>`).join(' , ')
    expect(text.replace(/ +/g, ' ').endsWith(`SELECT max( ${list} ) FROM v`)).toBe(true)
})

// The server does this work in the second that a call has with no wait. With a copy for each level, a slow server did not
// have the time for a formula of 31 levels
test('the copies of the parts grow as the formula, and not with its levels too', async () => {
    const copiedWith = async (levels: number) => {
        const ones = Array.from({ length: 29 }, () => 1)
        let sum = sql`${v}.x`
        for (let i = 0; i < levels; i++) sum = add(sum, ...ones)
        return (await writtenFor(sql`SELECT ${sum} FROM ${v}`)).copied
    }
    expect((await copiedWith(32)) / (await copiedWith(4))).toBeLessThan(9)
})
