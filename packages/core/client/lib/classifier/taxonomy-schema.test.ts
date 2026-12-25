import {
    MAX_TAXONOMY_LABELS,
    taxonomySchema,
} from '@tinycld/core/client/lib/classifier/taxonomy-schema'
import { expect, test } from 'vitest'

const row = (name: string, assignWhen = 'It is so') => ({
    id: `id of ${name}`,
    name,
    assignWhen,
    autoAction: false,
})
const listOf = (length: number) => Array.from({ length }, (_, index) => row(`label ${index}`))

/** The path and the message of each problem. */
const problemsOf = (rows: unknown[]) =>
    taxonomySchema
        .safeParse({ rows })
        .error?.issues.map(({ path, message }) => [path.join('.'), message]) ?? []

test('takes from 2 to 12 labels', () => {
    expect(problemsOf(listOf(2))).toEqual([])
    expect(problemsOf(listOf(MAX_TAXONOMY_LABELS))).toEqual([])
    const tooFew = [['rows', 'Add at least 2 labels: the model chooses one of them']]
    expect(problemsOf([])).toEqual(tooFew)
    expect(problemsOf(listOf(1))).toEqual(tooFew)
    expect(problemsOf(listOf(MAX_TAXONOMY_LABELS + 1))).toEqual([['rows', 'Use at most 12 labels']])
})

test('removes the space around the texts', () => {
    const { rows } = taxonomySchema.parse({ rows: [row(' Junk ', ' Spam '), row('Reply')] })
    expect(rows[0]).toMatchObject({ name: 'Junk', assignWhen: 'Spam' })
})

test('refuses the second of two equal names, also with another case and with space', () => {
    expect(problemsOf([row('Junk'), row('Reply'), row(' junk ')])).toEqual([
        ['rows.2.name', 'Another label has this name'],
    ])
})

test('refuses an empty text and one that the server refuses', () => {
    expect(problemsOf([row(' ', ' '), row('Reply')])).toEqual([
        ['rows.0.name', 'Enter a name'],
        ['rows.0.assignWhen', 'Describe when to use this label'],
    ])
    expect(problemsOf([row('n'.repeat(60), 'w'.repeat(2000)), row('Reply')])).toEqual([])
    expect(problemsOf([row('n'.repeat(61), 'w'.repeat(2001)), row('Reply')])).toEqual([
        ['rows.0.name', 'A name has at most 60 characters'],
        ['rows.0.assignWhen', 'This text has at most 2000 characters'],
    ])
})

// The server test with the same texts is in `client-bounds.test.ts`
test('counts an emoji as two, as the server does', () => {
    const textsOf = (name: number, assignWhen: number) =>
        row('😀'.repeat(name), '😀'.repeat(assignWhen))
    expect(problemsOf([textsOf(30, 1000), row('Reply')])).toEqual([])
    expect(problemsOf([textsOf(40, 1001), row('Reply')])).toEqual([
        ['rows.0.name', 'A name has at most 60 characters'],
        ['rows.0.assignWhen', 'This text has at most 2000 characters'],
    ])
})
