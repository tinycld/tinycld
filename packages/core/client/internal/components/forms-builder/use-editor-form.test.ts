// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { act, renderHook } from '@testing-library/react'
import { log } from '@tinycld/core/client/lib/logger'
import {
    moveField,
    newCustomField,
    newTableColumn,
    removeField,
    removeRule,
} from '@tinycld/core/shared/internal/lib/forms/builder'
import { widgetHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/widget'
import { defaultDefinitionFor } from '@tinycld/core/shared/lib/forms/host'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    dateIssues,
    draftPath,
    type EditorRow,
    editorResolver,
    fromDraft,
    numberIssues,
    SAVE_FAILED,
    toDraft,
    useEditorWithSave,
} from './use-editor-form'

/** A refusal of the server: it names one field. */
const refused = (field: string, message: string) =>
    new FerrobaseError('rejected', message, undefined, { reason: 'invalid_definition', field })

const plain = {
    id: 'f1',
    host: 'gizmos:widget',
    name: 'Widget',
    slug: 'widget',
    is_default: true,
    archived: false,
    position: 0,
    definition: defaultDefinitionFor(widgetHost),
}
const save = vi.fn(async () => {})
const host = {
    ...widgetHost,
    package: 'gizmos',
    packageName: 'Gizmos',
    ui: async () => ({ components: {} }),
}

function useEditorForm(row: EditorRow, rowHost: typeof host) {
    return useEditorWithSave(row, rowHost, { mutateAsync: save, isPending: false })
}

beforeEach(() => save.mockClear())

describe('useEditorForm', () => {
    it('loads the row into the form and applies draft operations', () => {
        const { result } = renderHook(() => useEditorForm(plain, host))
        expect(result.current.form.getValues('pages')).toEqual([{ key: 'main', title: 'Widget' }])
        act(() =>
            result.current.apply(def => ({
                ...def,
                fields: [
                    ...def.fields,
                    newCustomField('text', 'Nick', 'main', new Set(def.fields.map(f => f.key))),
                ],
            }))
        )
        expect(result.current.form.getValues('fields').at(-1)?.key).toBe('nick')
        expect(result.current.fields.fields.at(-1)).toMatchObject({ key: 'nick' })
        expect(result.current.isDirty).toBe(true)
    })
    it('says at once that a definition is too large, and does not send it', async () => {
        const { result } = renderHook(() => useEditorForm(plain, host))
        const options = Array.from({ length: 5000 }, (_, i) => ({
            value: `${i}`,
            label: `Option ${i}`,
        }))
        act(() =>
            result.current.apply(def => {
                const size = newCustomField(
                    'select',
                    'Size',
                    'main',
                    new Set(def.fields.map(f => f.key))
                )
                return { ...def, fields: [...def.fields, { ...size, options }] }
            })
        )
        let ok = true
        await act(async () => {
            ok = await result.current.save()
        })
        expect(ok).toBe(false)
        expect(save).not.toHaveBeenCalled()
        expect(result.current.form.formState.errors.root?.message).toMatch(
            /too large to save: \d+ KB of at most 128 KB\. The field "Size" takes the most \(\d+ KB\)/
        )
    })
    it('saves a valid definition and returns true', async () => {
        const { result } = renderHook(() => useEditorForm(plain, host))
        let ok = false
        await act(async () => {
            ok = await result.current.save()
        })
        expect(ok).toBe(true)
        expect(save).toHaveBeenCalledWith({
            id: 'f1',
            definition: expect.objectContaining({ version: 1 }),
        })
    })
    it('maps a server path error onto the form and returns false', async () => {
        save.mockRejectedValueOnce(refused('definition.fields.0.label', 'bad label'))
        const { result } = renderHook(() => useEditorForm(plain, host))
        let ok = true
        await act(async () => {
            ok = await result.current.save()
        })
        expect(ok).toBe(false)
        expect(result.current.form.getFieldState('fields.0.label').error?.message).toBe('bad label')
    })
    it('shows a server error on a file field accept list on its text input', async () => {
        save.mockRejectedValueOnce(refused('definition.fields.6.accept.0', 'bad type'))
        const { result } = renderHook(() => useEditorForm(plain, host))
        act(() =>
            result.current.apply(def => ({
                ...def,
                fields: [...def.fields, newCustomField('file', 'Doc', 'main', new Set())],
            }))
        )
        await act(async () => {
            await result.current.save()
        })
        expect(result.current.form.getFieldState('fields.6.acceptText').error?.message).toBe(
            'bad type'
        )
    })
    describe('typed defaults', () => {
        const withCount = (defaults: Record<string, string>) =>
            act(() =>
                result().apply(def => ({
                    ...def,
                    fields: [...def.fields, newCustomField('number', 'Count', 'main', new Set())],
                    defaults,
                }))
            )
        let hook: ReturnType<typeof renderHook<ReturnType<typeof useEditorForm>, unknown>>
        const result = () => hook.result.current
        const saveIt = async () => {
            let ok = false
            await act(async () => {
                ok = await result().save()
            })
            return ok
        }
        beforeEach(() => {
            hook = renderHook(() => useEditorForm(plain, host))
        })
        it('saves a number default typed as text as a number', async () => {
            withCount({ count: '5' })
            expect(await saveIt()).toBe(true)
            expect(save).toHaveBeenCalledWith({
                id: 'f1',
                definition: expect.objectContaining({ defaults: { count: 5 } }),
            })
        })
        it('refuses a number default that is not a number', async () => {
            withCount({ count: 'abc' })
            expect(await saveIt()).toBe(false)
            expect(save).not.toHaveBeenCalled()
            expect(result().form.getFieldState('defaults.count').error?.message).toBe(
                'Count default must be a number'
            )
        })
        it('drops an empty default', async () => {
            withCount({ count: '' })
            expect(await saveIt()).toBe(true)
            expect(save).toHaveBeenCalledWith({
                id: 'f1',
                definition: expect.objectContaining({ defaults: {} }),
            })
        })
    })
    it('refuses to save a definition that fails host validation', async () => {
        const { result } = renderHook(() => useEditorForm(plain, host))
        act(() =>
            result.current.apply(def => ({
                ...def,
                fields: def.fields.map(f => (f.key === 'name' ? { ...f, hidden: true } : f)),
            }))
        )
        let ok = true
        await act(async () => {
            ok = await result.current.save()
        })
        expect(ok).toBe(false)
        expect(result.current.form.getFieldState('fields.0.hidden').error?.message).toMatch(
            /cannot be hidden/
        )
        expect(save).not.toHaveBeenCalled()
    })
    it('applyRemoval reports what was dropped as a notice', () => {
        const { result } = renderHook(() => useEditorForm(plain, host))
        act(() =>
            result.current.apply(def => ({
                ...def,
                fields: [...def.fields, newCustomField('text', 'Nick', 'main', new Set())],
                defaults: { nick: 'x' },
            }))
        )
        act(() => {
            result.current.applyRemoval(def => removeField(def, 'nick'))
        })
        expect(result.current.notice).toMatch(/default/)
        expect(result.current.form.getValues('fields').some(f => f.key === 'nick')).toBe(false)
    })
})

const nick = newCustomField('text', 'Nick', 'main', new Set())
const withNick = {
    ...plain,
    definition: { ...plain.definition, fields: [...plain.definition.fields, nick] },
}

describe('useEditorForm reads the row once', () => {
    it('keeps the draft and the server error through an optimistic write and its rollback', async () => {
        const hook = renderHook(({ row }) => useEditorForm(row, host), {
            initialProps: { row: withNick },
        })
        act(() => {
            hook.result.current.applyRemoval(def => removeField(def, 'nick'))
        })
        const draft = hook.result.current.form.getValues()
        save.mockImplementationOnce(async () => {
            // pbtsdb applies the write to the live row, then rolls it back when the server refuses.
            hook.rerender({ row: { ...withNick, definition: { ...plain.definition } } })
            hook.rerender({ row: withNick })
            throw refused('definition.fields.0.label', 'bad label')
        })
        let ok = true
        await act(async () => {
            ok = await hook.result.current.save()
        })
        expect(ok).toBe(false)
        expect(hook.result.current.form.getValues()).toEqual(draft)
        expect(hook.result.current.form.getValues('fields').some(f => f.key === 'nick')).toBe(false)
        expect(hook.result.current.form.getFieldState('fields.0.label').error?.message).toBe(
            'bad label'
        )
        expect(hook.result.current.isChangedElsewhere).toBe(false)
    })
    it('reports a change made elsewhere and reloads it on request', () => {
        const hook = renderHook(({ row }) => useEditorForm(row, host), {
            initialProps: { row: plain },
        })
        expect(hook.result.current.isChangedElsewhere).toBe(false)
        hook.rerender({ row: withNick })
        expect(hook.result.current.isChangedElsewhere).toBe(true)
        expect(hook.result.current.form.getValues('fields').some(f => f.key === 'nick')).toBe(false)
        act(() => hook.result.current.reload())
        expect(hook.result.current.isChangedElsewhere).toBe(false)
        expect(hook.result.current.form.getValues('fields').some(f => f.key === 'nick')).toBe(true)
        expect(hook.result.current.isDirty).toBe(false)
    })
    it('is clean after a save and does not report its own save as a change elsewhere', async () => {
        const hook = renderHook(({ row }) => useEditorForm(row, host), {
            initialProps: { row: plain },
        })
        act(() => hook.result.current.apply(def => ({ ...def, fields: [...def.fields, nick] })))
        expect(hook.result.current.isDirty).toBe(true)
        await act(async () => {
            await hook.result.current.save()
        })
        expect(hook.result.current.isDirty).toBe(false)
        hook.rerender({ row: withNick })
        expect(hook.result.current.isChangedElsewhere).toBe(false)
    })
})

describe('useEditorForm edits while a save runs', () => {
    /** Saves a draft with one more field, and does `during` before the server answers. */
    async function saveWith(during: (editor: ReturnType<typeof useEditorForm>) => void) {
        const hook = renderHook(({ row }) => useEditorForm(row, host), {
            initialProps: { row: plain },
        })
        act(() => hook.result.current.apply(def => ({ ...def, fields: [...def.fields, nick] })))
        save.mockImplementationOnce(async () => {
            hook.rerender({ row: withNick })
            during(hook.result.current)
        })
        await act(async () => {
            await hook.result.current.save()
        })
        return hook
    }

    it('keeps them, dirty, over the saved definition', async () => {
        const hook = await saveWith(editor =>
            editor.form.setValue('fields.0.label', 'Later', { shouldDirty: true })
        )
        expect(hook.result.current.form.getValues('fields.0.label')).toBe('Later')
        expect(hook.result.current.isDirty).toBe(true)
        expect(hook.result.current.isChangedElsewhere).toBe(false)
        expect(hook.result.current.form.formState.defaultValues?.fields?.at(-1)?.key).toBe('nick')
    })

    it('saves them the next time, and is then clean', async () => {
        const hook = await saveWith(editor =>
            editor.form.setValue('fields.0.label', 'Later', { shouldDirty: true })
        )
        await act(async () => {
            await hook.result.current.save()
        })
        expect(save).toHaveBeenLastCalledWith({
            id: 'f1',
            definition: expect.objectContaining({
                fields: expect.arrayContaining([expect.objectContaining({ label: 'Later' })]),
            }),
        })
        expect(hook.result.current.isDirty).toBe(false)
    })

    it('keeps the error of an edit', async () => {
        const hook = await saveWith(editor => {
            editor.form.setValue('fields.0.label', '', { shouldDirty: true })
            editor.form.setError('fields.0.label', { message: 'Needs a label' })
        })
        expect(hook.result.current.form.getFieldState('fields.0.label').error?.message).toBe(
            'Needs a label'
        )
    })

    it('is clean when an edit was taken back before the answer', async () => {
        const hook = await saveWith(editor => {
            const label = editor.form.getValues('fields.0.label')
            editor.form.setValue('fields.0.label', 'Later', { shouldDirty: true })
            editor.form.setValue('fields.0.label', label, { shouldDirty: true })
        })
        expect(hook.result.current.isDirty).toBe(false)
    })
})

describe('useEditorForm errors', () => {
    it('puts a server error on a key that is not part of the definition on the form', async () => {
        save.mockRejectedValueOnce(refused('name', 'name taken'))
        const { result } = renderHook(() => useEditorForm(plain, host))
        act(() =>
            result.current.apply(def => ({
                ...def,
                fields: [...def.fields, newCustomField('text', 'Nick', 'main', new Set())],
            }))
        )
        await act(async () => {
            await result.current.save()
        })
        expect(result.current.form.formState.errors.root?.message).toBe('name taken')
    })
    it('keeps a field error on its field when a move shifts the field indexes', async () => {
        save.mockRejectedValueOnce(refused('definition.fields.2.label', 'bad label'))
        const { result } = renderHook(() => useEditorForm(plain, host))
        act(() =>
            result.current.apply(def => ({
                ...def,
                fields: [...def.fields, newCustomField('text', 'Nick', 'main', new Set())],
            }))
        )
        await act(async () => {
            await result.current.save()
        })
        expect(result.current.form.getValues('fields.2.key')).toBe('due')
        act(() => result.current.apply(def => moveField(def, 'due', 'main', 0)))
        expect(result.current.form.getValues('fields.0.key')).toBe('due')
        expect(result.current.form.getFieldState('fields.0.label').error?.message).toBe('bad label')
        expect(result.current.form.getFieldState('fields.2.label').error).toBeUndefined()
    })
    it('clears the selection when the selected field is removed', () => {
        const { result } = renderHook(() => useEditorForm(plain, host))
        act(() =>
            result.current.apply(def => ({
                ...def,
                fields: [...def.fields, newCustomField('text', 'Nick', 'main', new Set())],
            }))
        )
        act(() => result.current.select('nick'))
        act(() => {
            result.current.applyRemoval(def => removeField(def, 'nick'))
        })
        expect(result.current.selectedKey).toBeNull()
    })
    it('keeps the selection when another field is removed', () => {
        const { result } = renderHook(() => useEditorForm(plain, host))
        act(() =>
            result.current.apply(def => ({
                ...def,
                fields: [...def.fields, newCustomField('text', 'Nick', 'main', new Set())],
            }))
        )
        act(() => result.current.select('due'))
        act(() => {
            result.current.applyRemoval(def => removeField(def, 'nick'))
        })
        expect(result.current.selectedKey).toBe('due')
    })
    it('refuses to save a field with no label and shows it on the label', async () => {
        const { result } = renderHook(() => useEditorForm(plain, host))
        act(() =>
            result.current.apply(def => ({
                ...def,
                fields: [
                    ...def.fields,
                    { ...newCustomField('file', 'Doc', 'main', new Set()), label: '' },
                ],
            }))
        )
        await act(async () => {
            await result.current.save()
        })
        expect(save).not.toHaveBeenCalled()
        expect(result.current.form.getFieldState('fields.6.label').error).toBeTruthy()
    })
})

describe('useEditorForm saving and rules', () => {
    const rule = (key: string) => ({
        key,
        match: 'all' as const,
        when: [{ field: 'due', op: 'before' as const, value: '2026-01-31' }],
        actions: [{ action: 'set_value' as const, field: 'due', value: '2026-01-01' }],
    })
    const twoRules = {
        ...plain,
        definition: { ...plain.definition, rules: [rule('a'), rule('b'), rule('c')] },
    }

    it('shows a root message and does not throw when the save itself rejects', async () => {
        const logError = vi.spyOn(log, 'error').mockImplementation(() => {})
        const { result } = renderHook(() => {
            const editor = useEditorForm(plain, host)
            // Reading the errors during render subscribes the hook to them.
            return { editor, root: editor.form.formState.errors.root?.message }
        })
        const error = new Error('boom')
        vi.spyOn(result.current.editor.form, 'handleSubmit').mockReturnValue(() =>
            Promise.reject(error)
        )
        await act(async () => {
            await result.current.editor.saveSafely()
        })
        expect(result.current.root).toBe(SAVE_FAILED)
        expect(logError).toHaveBeenCalledWith('forms.builder.save', error, { formId: 'f1' })
        logError.mockRestore()
    })

    it('clears rule errors when a rule is removed, so none sit on the wrong card', () => {
        const { result } = renderHook(() => useEditorForm(twoRules, host))
        act(() => {
            result.current.form.setError('rules.1.when', { type: 'manual', message: 'bad' })
        })
        expect(result.current.form.getFieldState('rules.1.when').error).toBeTruthy()
        act(() => result.current.apply(def => removeRule(def, 'a')))
        expect(result.current.form.getValues('rules')).toHaveLength(2)
        expect(result.current.form.getFieldState('rules.0').error).toBeUndefined()
        expect(result.current.form.getFieldState('rules.0.when').error).toBeUndefined()
        expect(result.current.form.getFieldState('rules.1.when').error).toBeUndefined()
    })

    it('keeps rule errors when the rules did not change', () => {
        const { result } = renderHook(() => useEditorForm(twoRules, host))
        act(() => {
            result.current.form.setError('rules.1.when', { type: 'manual', message: 'bad' })
        })
        act(() => result.current.apply(def => ({ ...def, defaults: { ...def.defaults } })))
        expect(result.current.form.getFieldState('rules.1.when').error).toBeTruthy()
    })
})

describe('dateIssues', () => {
    const def = (patch: object) => ({ ...plain.definition, ...patch })
    it('flags a date default, set_value and before/after value that is not YYYY-MM-DD', () => {
        const issues = dateIssues(
            def({
                defaults: { due: 'soon' },
                rules: [
                    {
                        key: 'r',
                        match: 'all' as const,
                        when: [
                            { field: 'due', op: 'before' as const, value: '2026-13' },
                            { field: 'due', op: 'after' as const, value: '2026-01-31' },
                        ],
                        actions: [{ action: 'set_value' as const, field: 'due', value: 'later' }],
                    },
                ],
            }),
            widgetHost
        )
        expect(issues.map(i => i.path.join('.'))).toEqual([
            'defaults.due',
            'rules.0.when.0.value',
            'rules.0.actions.0.value',
        ])
        expect(issues[0].message).toBe('Use YYYY-MM-DD')
    })
    it('accepts a day, a day and a time, and the date expressions', () => {
        const issues = dateIssues(
            def({
                defaults: { due: '2026-01-31T09:30' },
                rules: [
                    {
                        key: 'r',
                        match: 'all' as const,
                        when: [{ field: 'due', op: 'before' as const, value: '2026-01-31' }],
                        actions: [
                            { action: 'set_value' as const, field: 'due', value: { today: [] } },
                        ],
                    },
                ],
            }),
            widgetHost
        )
        expect(issues).toEqual([])
    })
})

describe('numberIssues', () => {
    const amount = newCustomField('number', 'Amount', 'main', new Set())
    const issuesWith = (op: 'gt' | 'is_empty', ...values: (string | number | undefined)[]) =>
        numberIssues(
            {
                ...plain.definition,
                fields: [...plain.definition.fields, amount],
                rules: [
                    {
                        key: 'r',
                        match: 'all' as const,
                        when: values.map(value => ({
                            field: amount.key,
                            op,
                            value,
                        })),
                        actions: [],
                    },
                ],
            },
            widgetHost
        )
    it('flags a text that is no clear number, and not an empty value', () => {
        expect(issuesWith('gt', '12,5', 3, 'abc', undefined, '0x10', '')).toEqual(
            [0, 2, 4].map(index => ({
                path: ['rules', 0, 'when', index, 'value'],
                message: 'Enter a number',
            }))
        )
    })
    // Another client of the server can store one, and it compares as the number
    it('keeps a stored text that is a number', () => {
        expect(issuesWith('gt', '12.5', '-3')).toEqual([])
    })
    // No input shows it, so nobody could correct it
    it('keeps a stored text of an operator that has no value', () => {
        expect(issuesWith('is_empty', 'abc')).toEqual([])
    })
})

// `NumberInput` leaves a text that is no number in the draft
describe('the number settings of a field', () => {
    const errorsOf = async (field: object) => {
        const draft = { ...plain.definition, fields: [...plain.definition.fields, field] }
        const options = { fields: {}, shouldUseNativeValidation: false }
        const resolve = editorResolver(widgetHost)
        const { errors } = await resolve(draft as typeof plain.definition, undefined, options)
        return errors.fields?.[plain.definition.fields.length] ?? {}
    }
    it.each([
        ['number', 'min'],
        ['number', 'max'],
        ['number', 'step'],
        ['text', 'maxLength'],
        ['textarea', 'rows'],
        ['file', 'maxSizeMb'],
        ['computed', 'decimals'],
    ] as const)('of kind %s refuse a wrong text in %s', async (kind, name) => {
        const field = newCustomField(kind, 'Nick', 'main', new Set())
        expect(await errorsOf(field)).toEqual({})
        expect(await errorsOf({ ...field, [name]: '12,5' })).toHaveProperty(name)
    })
    it.each([
        ['text', 'maxLength'],
        ['number', 'min'],
        ['number', 'max'],
        ['computed', 'decimals'],
    ] as const)('of a column of kind %s refuse a wrong text in %s', async (kind, name) => {
        const table = newCustomField('table', 'Parts', 'main', new Set())
        const column = newTableColumn(kind, 'Nick', new Set())
        expect(await errorsOf({ ...table, columns: [column] })).toEqual({})
        const wrong = { ...table, columns: [{ ...column, [name]: '12,5' }] }
        expect(await errorsOf(wrong)).toHaveProperty(`columns.0.${name}`)
    })
})

describe('toDraft / fromDraft', () => {
    const withFile = (accept: string[]) => {
        const def = defaultDefinitionFor(widgetHost)
        return {
            ...def,
            fields: [
                ...def.fields,
                { ...newCustomField('file', 'Doc', 'main', new Set()), accept },
            ],
        }
    }
    it('round-trips file accept', () => {
        const draft = toDraft(withFile(['image/*', 'application/pdf']))
        expect(draft.fields.at(-1)).toMatchObject({ acceptText: 'image/*, application/pdf' })
        const back = fromDraft(draft, widgetHost).fields.at(-1)
        expect(back).toMatchObject({ accept: ['image/*', 'application/pdf'] })
        expect(back).not.toHaveProperty('acceptText')
    })
    it('splits, trims and drops empties', () => {
        const draft = toDraft(withFile([]))
        const file = draft.fields.at(-1)
        if (file) file.acceptText = 'image/*, , x'
        expect(fromDraft(draft, widgetHost).fields.at(-1)).toMatchObject({
            accept: ['image/*', 'x'],
        })
    })
    it('drops optional props a cleared input left as an empty string', () => {
        const def = defaultDefinitionFor(widgetHost)
        const nick = { ...newCustomField('number', 'Nick', 'main', new Set()), min: 1 }
        const draft = toDraft({ ...def, fields: [...def.fields, nick] })
        const cleared = { ...draft, fields: draft.fields.map(f => ({ ...f, description: '' })) }
        const out = fromDraft(cleared, widgetHost)
        expect(out.fields.at(-1)).toMatchObject({ min: 1 })
        expect(out.fields.some(f => 'description' in f)).toBe(false)
    })
})

describe('draftPath', () => {
    it('points accept errors at the acceptText input', () => {
        expect(draftPath('fields.3.accept.0')).toBe('fields.3.acceptText')
        expect(draftPath('fields.3.accept')).toBe('fields.3.acceptText')
        expect(draftPath('fields.3.label')).toBe('fields.3.label')
    })
})
