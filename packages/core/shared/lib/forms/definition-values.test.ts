import { definitionProblems } from '@tinycld/core/shared/internal/lib/forms/check-definition'
import { widgetHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/widget'
import { describe, expect, it } from 'vitest'
import { definitionSchema } from './definition'
import { defaultDefinitionFor } from './host'

const options = [{ value: 'a', label: 'A' }]
const FIELDS = {
    rate: { kind: 'number', label: 'Rate', min: 1, max: 10 },
    code: { kind: 'text', label: 'Code', maxLength: 3 },
    size: { kind: 'select', label: 'Size', options },
    tags: { kind: 'select', label: 'Tags', options, multiple: true },
    day: { kind: 'date', label: 'Day' },
    done: { kind: 'toggle', label: 'Done' },
}
type Key = keyof typeof FIELDS

/** A definition of the host with one custom field, and one hidden: nobody could correct its value. */
function withField(key: Key, more: (page: string) => object) {
    const base = defaultDefinitionFor(widgetHost)
    const page = base.pages[0].key
    const field = { key, page, hidden: true, ...FIELDS[key] }
    return { ...base, fields: [...base.fields, field], ...more(page) }
}
const setting = (key: Key, value: unknown, ...others: object[]) => ({
    key: 'r1',
    when: [{ field: key, op: key === 'done' ? 'is_false' : 'is_empty' }],
    actions: [...others, { action: 'set_value', field: key, value }],
})
const problemsOf = (raw: object) => {
    const full = definitionSchema.safeParse(raw)
    return definitionProblems(full.success ? full.data : raw, widgetHost).problems
}

const WRONG: [Key, unknown, string][] = [
    ['rate', 20, 'is above its maximum'],
    ['rate', 0, 'is below its minimum'],
    ['rate', '5', 'must be a number'],
    ['rate', { today: [] }, 'must be a number'],
    ['code', 'long', 'is too long: at most 3 characters'],
    ['code', { today: [] }, 'is too long: at most 3 characters'],
    ['size', 'b', 'is not one of its options'],
    ['tags', ['a', 'b'], 'has a value that is not an option'],
    ['tags', 'a', 'must be a list'],
    ['day', 'soon', 'must be a date (YYYY-MM-DD)'],
    ['done', 'yes', 'must be on or off'],
]
const RIGHT: [Key, unknown][] = [
    ['rate', 10],
    ['rate', null],
    ['code', 'abc'],
    ['size', 'a'],
    ['tags', ['a']],
    ['day', { addDays: [{ today: [] }, 3] }],
    ['done', false],
]

describe('a value of the owner that the field itself refuses', () => {
    it.each(WRONG)('is refused as a default: %s = %j', (key, value, problem) => {
        const raw = withField(key, () => ({ defaults: { [key]: value } }))
        expect(problemsOf(raw)).toEqual({
            [`definition.defaults.${key}`]: `${FIELDS[key].label} default ${problem}`,
        })
    })
    it.each(WRONG)('is refused as a set_value: %s = %j', (key, value, problem) => {
        const raw = withField(key, () => ({ rules: [setting(key, value)] }))
        expect(problemsOf(raw)).toEqual({
            'definition.rules.0.actions.0.value': `${FIELDS[key].label} ${problem}`,
        })
    })
    it.each(RIGHT)('and one that it takes is saved: %s = %j', (key, value) => {
        const raw = withField(key, () => ({
            defaults: { [key]: value },
            rules: [setting(key, value)],
        }))
        expect(problemsOf(raw)).toEqual({})
    })
    it('takes an option that a rule gives the field', () => {
        const given = {
            action: 'set_options',
            field: 'size',
            options: [{ value: 'b', label: 'B' }],
        }
        const raw = withField('size', () => ({ rules: [setting('size', 'b', given)] }))
        expect(problemsOf(raw)).toEqual({})
    })
    it('has the limit of a built-in text', () => {
        const text = widgetHost.builtin.find(b => b.kind === 'text')
        const host = {
            ...widgetHost,
            builtin: widgetHost.builtin.map(b => (b === text ? { ...b, maxLength: 3 } : b)),
        }
        const base = defaultDefinitionFor(host)
        const { problems } = definitionProblems(
            { ...base, defaults: { [text?.key ?? '']: 'long' } },
            host
        )
        expect(Object.values(problems)).toEqual([expect.stringContaining('default is too long')])
    })
})
