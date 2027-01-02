import { entryProblems } from '@tinycld/core/server/internal/automation/checks'
import type { SchemaShape } from '@tinycld/core/server/internal/automation/parts'
import type { RelationMatch } from '@tinycld/core/shared/lib/automation/types'
import { describe, expect, test } from 'vitest'

const schema: SchemaShape = {
    'gadgets/shelves': {
        fields: {
            title: { type: 'text' },
            size: { type: 'number' },
            closed: { type: 'boolean' },
            kind: { type: 'select', options: ['wood', 'steel'] },
        },
    },
    'gadgets/boxes': {
        fields: {
            title: { type: 'text' },
            shelf: { type: 'relation', target: 'gadgets/shelves' },
        },
    },
}

const parts = { server: {} as never, schema }

/** The problems of a condition on `field` and of a param, each with the match. */
function problemsOf(match: RelationMatch, field = 'shelf') {
    return entryProblems(
        'gadgets',
        {
            triggers: [
                {
                    id: 'boxed',
                    label: 'A box',
                    collection: 'gadgets/boxes',
                    on: 'create',
                    fields: [{ key: field, label: 'Field', relationMatch: match }],
                },
            ],
            actions: [
                {
                    id: 'move',
                    label: 'Move',
                    kind: 'native',
                    params: [
                        {
                            key: 'shelf',
                            type: 'relation',
                            relationTarget: 'gadgets/shelves',
                            relationMatch: match,
                        },
                    ],
                },
            ],
        },
        {
            ...parts,
            actions: { move: { run: async () => {}, mayUseRecord: { shelf: async () => true } } },
        }
    )
}

describe('relationMatch of a field and of a param', () => {
    test('takes a value of the type of each field', () => {
        expect(problemsOf({ title: 'a', size: 2, closed: false, kind: 'wood' })).toEqual([])
    })

    test.each<[string, RelationMatch, string]>([
        ['an unknown field', { colour: 'red' }, "'gadgets/shelves' has no field 'colour'"],
        ['a text for a boolean', { closed: 'false' }, "'closed' is a boolean"],
        ['a text for a number', { size: '2' }, "'size' is a number"],
        ['a number for a text', { title: 2 }, "'title' is a text"],
        ['an unknown option', { kind: 'glass' }, "'kind' has no option 'glass'"],
    ])('refuses %s', (_name, match, problem) => {
        expect(problemsOf(match)).toEqual([
            expect.stringContaining(`trigger 'boxed': `),
            expect.stringContaining(`action 'move' `),
        ])
        for (const found of problemsOf(match)) expect(found).toContain(problem)
    })

    test('refuses a field that is no relation', () => {
        expect(problemsOf({ size: 2 }, 'title')).toEqual([
            "gadgets: trigger 'boxed': 'title' has relationMatch and is no relation",
        ])
    })
})
