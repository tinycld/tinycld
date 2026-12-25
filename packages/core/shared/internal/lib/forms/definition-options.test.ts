import { CORE_FORM_HOSTS } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import {
    type FormDefinition,
    validateDefinitionForHost,
} from '@tinycld/core/shared/internal/lib/forms/definition-schema'
import { hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import { expect, test } from 'vitest'

// A choice field takes, as a default and as a set value, its own options and those that any rule gives it
const host = hostDefSchema.parse(CORE_FORM_HOSTS[0])
const KEYS = ['a', 'b', 'c', 'd']
const VALUES = ['p', 'q', 'r', 's', 't']
const option = (value: string) => ({ value, label: value })

function randomOf(seed: number) {
    let state = seed
    const below = (n: number) => {
        state = (state * 48271) % 2147483647
        return state % n
    }
    return <T>(list: readonly T[]): T => list[below(list.length)]
}

function randomDefinition(seed: number): FormDefinition {
    const pick = randomOf(seed * 7919)
    const set = () =>
        pick([true, false])
            ? { action: 'set_options' as const, field: pick(KEYS), options: [option(pick(VALUES))] }
            : { action: 'set_value' as const, field: pick(KEYS), value: pick(VALUES) }
    return {
        version: 1,
        pages: [{ key: 'main', title: 'Main' }],
        fields: KEYS.map(key => ({
            key,
            kind: 'select',
            label: key,
            page: 'main',
            width: 'full',
            required: false,
            hidden: false,
            options: [option(pick(VALUES))],
            display: 'dropdown',
            multiple: false,
        })),
        rules: Array.from({ length: pick([1, 2, 3, 4]) }, (_, i) => ({
            key: `r${i}`,
            match: 'all',
            when: [{ field: 'a', op: 'is_empty' }],
            actions: [set(), set()],
        })),
        defaults: { [pick(KEYS)]: pick(VALUES), [pick(KEYS)]: pick(VALUES) },
        submit: { required: [] },
    }
}

/** The paths of the values that no option has, by a plain search of all rules for each value. */
function wrongValues(def: FormDefinition): string[] {
    const actions = def.rules.flatMap(rule => rule.actions)
    const isOption = (key: string, value: unknown) =>
        def.fields.some(
            f => f.key === key && f.kind === 'select' && f.options.some(o => o.value === value)
        ) ||
        actions.some(
            a => a.action === 'set_options' && a.field === key && a.options[0].value === value
        )
    const defaults = Object.entries(def.defaults)
        .filter(([key, value]) => !isOption(key, value))
        .map(([key]) => `defaults.${key}`)
    const set = def.rules.flatMap((rule, ri) =>
        rule.actions.flatMap((a, ai) =>
            a.action === 'set_value' && !isOption(a.field, a.value)
                ? [`rules.${ri}.actions.${ai}.value`]
                : []
        )
    )
    return [...defaults, ...set]
}

test('the options that rules give a choice field count for its values', () => {
    let found = 0
    for (let seed = 1; seed <= 500; seed++) {
        const def = randomDefinition(seed)
        const expected = wrongValues(def)
        const issues = validateDefinitionForHost(def, host)
        expect(
            issues.map(issue => issue.path.join('.')),
            `seed ${seed}`
        ).toEqual(expected)
        found += expected.length
    }
    // Both verdicts must be in the definitions
    expect(found).toBeGreaterThan(200)
    expect(found).toBeLessThan(2000)
})
