// @vitest-environment happy-dom
import { act, cleanup, fireEvent } from '@testing-library/react'
import {
    addField,
    type DraftDefinition,
    moveField,
    newCustomField,
    newTableColumn,
    normalizeDraft,
    removeField,
} from '@tinycld/core/shared/internal/lib/forms/builder'
import { gizmos } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import type { FormDefinition, FormField } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor } from '@tinycld/core/shared/lib/forms/host'
import { afterEach, expect, it } from 'vitest'
import { openEditor } from './editor-inputs-kit'
import { fromDraft } from './use-editor-form'

// One person in the builder with the real inputs, against a plain definition that gets the same steps. Each seed is one
// random order of steps. For a long run, set EDITOR_MODEL_SEEDS and EDITOR_MODEL_FROM.

const { EDITOR_MODEL_SEEDS, EDITOR_MODEL_FROM } = process.env
const SEEDS = Number(EDITOR_MODEL_SEEDS ?? 15)
const FROM = Number(EDITOR_MODEL_FROM ?? 1)
const STEPS = 20

afterEach(cleanup)

type Random = (below: number) => number

/** Numbers from a seed (mulberry32), so a failure comes back. */
function randomOf(seed: number): Random {
    let state = seed
    return below => {
        state = (state + 0x6d2b79f5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) % below
    }
}

const TEXTS = ['placeholder', 'description']
/** The props that an input can clear, by kind, and those that are text. */
const PROPS = {
    text: [...TEXTS, 'maxLength'],
    textarea: [...TEXTS, 'rows'],
    number: [...TEXTS, 'min', 'max', 'step'],
    date: ['description'],
    select: ['description'],
    file: ['description'],
    computed: ['description'],
    table: ['description', 'columns.0.maxLength'],
} as const
type Kind = keyof typeof PROPS
const KINDS = Object.keys(PROPS) as Kind[]

const standard = defaultDefinitionFor(gizmos)
const page = standard.pages[0].key
const at = standard.fields.length

const pick = <T>(random: Random, list: readonly T[]): T => list[random(list.length)]

/** The field with `prop` set. An empty text takes the prop away, as a definition has it. */
function withProp(field: FormField, prop: string, text: string): FormField {
    const [head, , name] = prop.split('.')
    if (field.kind === 'table' && head === 'columns') {
        const [first, ...rest] = field.columns
        return { ...field, columns: [set(first, name, text), ...rest] }
    }
    return set(field, prop, text)
}
function set<T extends object>(holder: T, prop: string, text: string): T {
    const { [prop]: _old, ...rest } = holder as Record<string, unknown>
    if (text === '') return rest as T
    return { ...rest, [prop]: TEXTS.includes(prop) ? text : Number(text) } as T
}
function textOf(field: FormField, prop: string): string {
    const holder = prop.startsWith('columns') && field.kind === 'table' ? field.columns[0] : field
    const value = Object.entries(holder).find(([key]) => key === prop.split('.').at(-1))?.[1]
    return String(value ?? '')
}

class Person {
    truth: FormDefinition
    selected: string
    count = 0
    steps: string[] = []
    readonly editor: ReturnType<typeof openEditor>

    constructor(readonly random: Random) {
        const fields = [0, 1, 2].map(() => this.newField())
        this.truth = { ...standard, fields: [...standard.fields, ...fields] }
        this.selected = fields[0].key
        this.editor = openEditor(this.truth, this.selected)
        this.openColumn()
    }

    newField(): FormField {
        const { random } = this
        const kind = pick(random, KINDS)
        const key = `f${++this.count}`
        let field: FormField = newCustomField(kind, key, page, new Set())
        if (field.kind === 'table') {
            const second = newTableColumn('text', 'Second', new Set(['item']))
            field = { ...field, columns: [...field.columns, second] }
        }
        for (const prop of PROPS[kind])
            if (random(2)) field = withProp(field, prop, this.valueFor(prop))
        return random(2) ? { ...field, narrowWidth: 'half' } : field
    }

    valueFor(prop: string) {
        if (TEXTS.includes(prop)) return `t${this.random(50)}`
        // The schema refuses a minimum above the maximum
        return String((prop === 'max' ? 100 : 1) + this.random(30))
    }

    get field() {
        const found = this.truth.fields.find(({ key }) => key === this.selected)
        if (!found) throw new Error(`${this.selected} is gone`)
        return found
    }

    get own() {
        return this.truth.fields.slice(at)
    }

    setField(next: FormField) {
        const fields = this.truth.fields.map(field => (field.key === next.key ? next : field))
        this.truth = { ...this.truth, fields }
    }

    /** The settings of the first column are on the screen for each table. */
    openColumn() {
        const { field, editor } = this
        if (field.kind !== 'table') return
        const [first] = field.columns
        if (document.querySelector('[data-testid="form-column-settings"]')) return
        editor.press(`Edit column ${first.label}`)
    }

    select(key: string) {
        this.selected = key
        this.editor.select(key)
        this.openColumn()
    }

    type() {
        const { field, random } = this
        const what = random(4)
        if (what === 0) {
            const isHalf = random(2) === 0
            this.editor.choose('On narrow screens', isHalf ? 'Half' : 'Default')
            const { narrowWidth: _old, ...rest } = field
            this.setField(isHalf ? { ...rest, narrowWidth: 'half' } : rest)
            return
        }
        const prop = pick(random, PROPS[field.kind as Kind])
        const value = random(2) ? this.valueFor(prop) : ''
        fireEvent.change(this.editor.inputOf(prop), { target: { value } })
        this.setField(withProp(field, prop, value))
    }

    apply(change: (def: DraftDefinition) => DraftDefinition) {
        act(() => this.editor.now().apply(change))
        this.truth = normalizeDraft(change(this.truth))
    }

    remove() {
        const others = this.own.filter(({ key }) => key !== this.selected)
        if (others.length === 0) return
        const { key } = pick(this.random, others)
        act(() => {
            this.editor.now().applyRemoval(def => removeField(def, key))
        })
        this.truth = normalizeDraft(removeField(this.truth, key).definition)
    }

    moveColumn() {
        const { field } = this
        if (field.kind !== 'table') return
        const [first, second] = field.columns
        this.editor.press(`Move column ${first.label} down`)
        this.setField({ ...field, columns: [second, first] })
        // The card of the column that is now the first one
        if (!document.querySelector(`[data-testid$=".columns.0.maxLength"]`))
            this.editor.press(`Edit column ${second.label}`)
    }

    /** Another admin saved other fields, in another order, and this person takes them. */
    reload() {
        const { random } = this
        const kept = this.own.filter(({ key }) => key === this.selected || random(4) > 0)
        const texts = kept.map(field =>
            (PROPS[field.kind as Kind] as readonly string[]).reduce(
                (next, prop) => (random(2) ? withProp(next, prop, '') : next),
                field
            )
        )
        const fields = random(2) ? texts.toReversed() : [this.newField(), ...texts]
        this.truth = { ...this.truth, fields: [...standard.fields, ...fields] }
        this.editor.store(this.truth)
        this.editor.reload()
    }

    async step() {
        const { random } = this
        const what = random(12)
        const name = ['type', 'type', 'type', 'type', 'select', 'select', 'move', 'add'][what]
        this.steps.push(`${name ?? ['remove', 'column', 'save', 'reload'][what - 8]}`)
        if (what < 4) this.type()
        else if (what < 6) this.select(pick(random, this.own).key)
        else if (what === 6) {
            const { key } = pick(random, this.own)
            const to = random(at + this.own.length)
            this.apply(def => moveField(def, key, page, to))
            // Its own fields stay behind the standard ones, which the panel does not edit here
            this.keepStandardFirst()
        } else if (what === 7) {
            const field = this.newField()
            const to = at + random(this.own.length + 1)
            this.apply(def => addField(def, field, to))
        } else if (what === 8) this.remove()
        else if (what === 9) this.moveColumn()
        else if (what === 10) await this.save()
        else this.reload()
    }

    keepStandardFirst() {
        const isStandard = ({ key }: { key: string }) => standard.fields.some(f => f.key === key)
        this.apply(def => ({
            ...def,
            fields: [...standard.fields, ...def.fields.filter(field => !isStandard(field))],
        }))
    }

    async save() {
        expect(await this.editor.save()).toEqual(this.truth)
        expect(this.editor.now().isDirty).toBe(false)
        expect(this.editor.now().isChangedElsewhere).toBe(false)
    }

    check() {
        const { editor, field, truth } = this
        for (const prop of PROPS[field.kind as Kind])
            expect(editor.inputOf(prop).value, prop).toBe(textOf(field, prop))
        const draft = editor.now().form.getValues()
        expect(fromDraft(draft, gizmos).fields).toEqual(truth.fields)
        expect(normalizeDraft(draft).fields).toEqual(truth.fields)
    }
}

it('no step in the builder puts a text of one field in another', async () => {
    const bad: string[] = []
    for (let seed = FROM; seed < FROM + SEEDS; seed++) {
        const person = new Person(randomOf(seed))
        try {
            for (let i = 0; i < STEPS; i++) {
                await person.step()
                person.check()
            }
            await person.save()
        } catch (error) {
            bad.push(`seed ${seed}, ${person.steps.join(' ')}: ${error}`)
        }
        cleanup()
    }
    expect(bad).toEqual([])
})
