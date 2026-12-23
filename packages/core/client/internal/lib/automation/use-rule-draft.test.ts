// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { emptyDraft, type RuleDraft } from '@tinycld/core/client/internal/lib/automation/draft'
import {
    useDraftValues,
    useRuleDraft,
} from '@tinycld/core/client/internal/lib/automation/use-rule-draft'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { afterEach, describe, expect, test, vi } from 'vitest'

const text = (key: string, label: string) => ({ key, label, type: 'text' as const })
const action = (ref: string, given: object = {}) => ({
    ref,
    pkg: 'gadgets',
    label: ref,
    kind: 'native' as const,
    params: [],
    available: true,
    ...given,
})
const title = { key: 'title', label: 'Title', field: text('title', 'Title'), template: true }
const catalog: CatalogResponse = {
    triggers: [
        {
            ref: 'core:manual',
            pkg: 'core',
            label: 'Run manually',
            synthetic: 'manual',
            fields: [],
        },
        {
            ref: 'gadgets:created',
            pkg: 'gadgets',
            label: 'A gadget is created',
            collection: 'gadgets/gadgets',
            fields: [text('name', 'Name')],
        },
    ],
    actions: [
        action('gadgets:ping'),
        action('gadgets:tell', { params: [{ ...title, required: true }] }),
        action('gadgets:gone', { available: false, params: [{ ...title, required: true }] }),
    ],
}

function renderDraft(given: Partial<RuleDraft> = {}) {
    const initial = { ...emptyDraft('personal'), ...given }
    return renderHook(({ known }) => useRuleDraft(useDraftValues(initial), known, initial), {
        initialProps: { known: catalog },
    })
}
type View = ReturnType<typeof renderDraft>['result']

/** Gives the draft of the save, or undefined when the checks stop it. */
async function save({ current }: View): Promise<RuleDraft | undefined> {
    const onSave = vi.fn()
    await act(async () => {
        await current.handleSubmit(onSave)()
    })
    return onSave.mock.calls[0]?.[0]
}

const CONDITIONS: RuleDraft['conditions'] = {
    match: 'all',
    groups: [
        {
            uid: 'g1',
            match: 'all',
            conditions: [{ uid: 'c1', field: 'name', op: 'contains', value: 'x' }],
        },
    ],
}

afterEach(cleanup)

describe('a save', () => {
    test('of an empty draft stops, and each error is on its part', async () => {
        const { result } = renderDraft()
        expect(result.current.errors).toEqual({})
        expect(await save(result)).toBeUndefined()
        const { name, trigger, actions } = result.current.errors
        expect([name, trigger, actions].map(error => error?.message)).toEqual([
            'Name is required',
            'Trigger is required',
            'At least one action is required',
        ])
    })

    test('gives the draft, with the name trimmed', async () => {
        const { result } = renderDraft({ name: ' Sorter ', trigger: 'core:manual' })
        act(() => void result.current.addAction('gadgets:ping'))
        expect(await save(result)).toMatchObject({
            name: 'Sorter',
            actions: [{ ref: 'gadgets:ping', params: {} }],
        })
    })

    test('after it, the errors follow each change', async () => {
        const { result } = renderDraft({ name: 'Sorter', trigger: 'core:manual' })
        let uid = ''
        act(() => {
            uid = result.current.addAction('gadgets:gone')
        })
        expect(await save(result)).toBeUndefined()
        // The error of the action does not hide the one of its param
        expect(result.current.errors.actions?.[0]?.message).toMatch(/not available/)
        expect(result.current.errors.actions?.[0]?.params?.title?.message).toBe('Title is required')
        act(() => result.current.setParam(uid, 'title', 'Hello'))
        await waitFor(() => expect(result.current.errors.actions?.[0]?.params).toBeUndefined())
        act(() => result.current.removeAction(uid))
        await waitFor(() =>
            expect(result.current.errors.actions?.message).toBe('At least one action is required')
        )
    })

    test('takes the fields of the newest catalog', async () => {
        const [group] = CONDITIONS.groups
        const answer = { uid: 'c1', field: 'fields.answer', op: 'contains', value: 'x' }
        const { result, rerender } = renderDraft({
            name: 'Sorter',
            trigger: 'gadgets:created',
            conditions: {
                match: 'all',
                groups: group ? [{ ...group, conditions: [answer] }] : [],
            },
            actions: [{ uid: 'a1', ref: 'gadgets:ping', params: {} }],
        })
        expect(await save(result)).toBeUndefined()
        const triggers = catalog.triggers.map(trigger => ({
            ...trigger,
            fields: [...trigger.fields, text('fields.answer', 'Answer')],
        }))
        rerender({ known: { ...catalog, triggers } })
        expect(await save(result)).toBeDefined()
    })
})

describe('a change', () => {
    test('of the trigger clears what was made for the old one, but not the same choice again', () => {
        const { result } = renderDraft({ trigger: 'gadgets:created', conditions: CONDITIONS })
        act(() => void result.current.addAction('gadgets:ping'))
        act(() => result.current.selectTrigger('gadgets:created'))
        expect(result.current.draft.conditions).toEqual(CONDITIONS)
        expect(result.current.draft.actions).toHaveLength(1)
        act(() => result.current.selectTrigger('core:manual'))
        expect(result.current.draft).toMatchObject({
            trigger: 'core:manual',
            triggerConfig: {},
            conditions: { match: 'all', groups: [] },
            actions: [],
        })
    })

    test('makes the draft dirty, and its way back makes it clean', () => {
        const { result } = renderDraft({ trigger: 'gadgets:created' })
        expect(result.current.isDirty).toBe(false)
        act(() => result.current.setConditions(CONDITIONS))
        expect(result.current.isDirty).toBe(true)
        act(() => result.current.setConditions({ match: 'all', groups: [] }))
        expect(result.current.isDirty).toBe(false)
    })
})
