// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { forgetSaves } from '@tinycld/core/client/internal/lib/forms/record-saves'
import { checkHostRecord } from '@tinycld/core/server/internal/forms/check-record'
import { lostChangeText, NOT_IN_FORM } from '@tinycld/core/shared/internal/lib/forms/messages'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
    AutoEditPage,
    type Create,
    CreatePage,
    type Edit,
    EditPage,
    type Forms,
    type Gadget,
    hostDef,
} from './record-size.compiled'
import type { PatchResult } from './use-form-edit'

// The form of a record with its real inputs, and the check of the server on what the form sends.

/** The messages that the shell shows outside the form. */
let notices: string[] = []
let stopNotices = () => {}
beforeEach(() => {
    notices = []
    stopNotices = onErrorNotice(({ body }) => notices.push(body))
})
afterEach(() => {
    cleanup()
    forgetSaves()
    stopNotices()
})

const LOST_CHANGE =
    '"The size" is not a field of the form of this record now, so your change to it was not saved.'

const field = (key: string, kind: string, more: object = {}) => ({
    key,
    kind,
    page: 'main',
    label: `The ${key}`,
    ...more,
})
const formOf = (id: string, fields: object[], rules: object[] = []): Forms[number] => ({
    id,
    definition: definitionSchema.parse({
        version: 1,
        pages: [{ key: 'main', title: 'Main' }],
        fields: [{ ...field('title', 'builtin'), label: 'Title' }, ...fields],
        rules,
    }),
})
const note = field('note', 'textarea')
const big = field('big', 'markdown')
const hideBig = {
    key: 'r',
    match: 'all',
    when: [{ field: 'title', op: 'eq', value: 'Hide' }],
    actions: [{ action: 'hide', field: 'big' }],
}

type Page = ReturnType<typeof render>

function inputOf(page: Page, key: string) {
    const box = page.getByTestId(`form-field-${key}`)
    const input = box.matches('textarea, input') ? box : box.querySelector('textarea, input')
    if (!input) throw new Error(`No input for ${key}`)
    return input as HTMLInputElement
}
const type = (page: Page, key: string, value: string) =>
    act(async () => {
        fireEvent.change(inputOf(page, key), { target: { value } })
    })
const errorOf = (page: Page, key: string) =>
    page.queryByTestId(`form-field-${key}-error`)?.textContent ?? null
const aboveForm = (page: Page) => page.queryByTestId('form-error-summary')?.textContent ?? null

function start(forms: Forms, fields: Record<string, unknown>, title = 'T') {
    let edit: Edit | undefined
    let shown = { forms, record: { id: 'w', title, form: forms[0].id, fields } as Gadget }
    const element = () =>
        createElement(EditPage, {
            ...shown,
            onRender: now => {
                edit = now
            },
        })
    const page = render(element())
    const now = () => {
        if (!edit) throw new Error('The page did not render')
        return edit
    }
    return {
        page,
        now,
        show: (next: Partial<typeof shown>) => {
            shown = { ...shown, ...next }
            page.rerender(element())
        },
        patch: async () => {
            let result: PatchResult | null = null
            await act(async () => {
                result = await now().patch()
            })
            return result as PatchResult | null
        },
    }
}

/** The refusal of the server for the write of a client, or null. */
async function refusalOf(result: PatchResult | null, live: Gadget, forms: Forms) {
    if (result === null) throw new Error('The form sent nothing')
    const formNow = forms.find(({ id }) => id === live.form)
    if (!formNow) throw new Error('No such form')
    const { definition } = formNow
    const sentFields = Object.keys(result.fields).length > 0 ? { fields: result.fields } : {}
    const { errors, notInForm } = await checkHostRecord({
        host: hostDef,
        definition,
        siblings: () => [],
        record: { ...live, ...result.columns, ...sentFields },
        old: live,
        client: { oldForm: definition },
        hasSizeLimit: true,
    })
    const [first] = Object.entries(errors)
    if (!first) return null
    const [at, message] = first
    return new FerrobaseError('rejected', message, undefined, {
        reason: notInForm === undefined ? 'invalid_record' : NOT_IN_FORM,
        field: at,
    })
}

describe('the size of the custom fields in the form of a record', () => {
    it('counts the values of an earlier form, and says how to make them smaller', async () => {
        const forms = [formOf('f', [note])]
        const { page, patch } = start(forms, { memo: 'a'.repeat(255_000) })
        await type(page, 'note', 'b'.repeat(9_000))
        expect(await patch()).toBeNull()
        expect(aboveForm(page)).toContain('"memo", a field that an earlier form of this record had')
        await type(page, 'note', 'b')
        expect(aboveForm(page)).toBeNull()
        expect((await patch())?.fields).toEqual({ memo: 'a'.repeat(255_000), note: 'b' })
    })

    it('shows the message for a field that a rule hides', async () => {
        const forms = [formOf('f', [big, note], [hideBig])]
        const { page, patch } = start(forms, { big: 'a'.repeat(255_000) }, 'Hide')
        await type(page, 'note', 'b'.repeat(9_000))
        expect(await patch()).toBeNull()
        expect(aboveForm(page)).toContain('"The big", which a rule of the form hides now')
    })

    it('shows that message also in a form that saves by itself', async () => {
        const forms = [formOf('f', [big, note], [hideBig])]
        const fields = { big: 'a'.repeat(255_000) }
        const saved: Record<string, unknown>[] = []
        const record: Gadget = { id: 'w', title: 'Hide', form: 'f', fields }
        const save = async (split: { fields: Record<string, unknown> }) => {
            saved.push(split.fields)
        }
        const page = render(
            createElement(AutoEditPage, { forms, record, save, onRender: () => {} })
        )
        const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 20)))
        await type(page, 'note', 'b'.repeat(9_000))
        await settle()
        expect(aboveForm(page)).toContain('"The big", which a rule of the form hides now')
        expect(saved).toEqual([])
        await type(page, 'note', 'b')
        await settle()
        expect(aboveForm(page)).toBeNull()
        expect(saved).toEqual([{ ...fields, note: 'b' }])
    })

    it('takes the error away when another field gets shorter', async () => {
        const { page, patch } = start([formOf('f', [big, note])], { big: 'a'.repeat(255_000) })
        await type(page, 'note', 'b'.repeat(9_000))
        expect(await patch()).toBeNull()
        expect(errorOf(page, 'big')).toContain('The most is in "The big". Make it shorter.')
        await type(page, 'note', 'b'.repeat(8_999))
        expect(errorOf(page, 'big')).not.toBeNull()
        await type(page, 'note', 'b')
        expect(errorOf(page, 'big')).toBeNull()
        expect(await patch()).not.toBeNull()
    })

    it('lets a column above the limit get smaller in steps, as the server does', async () => {
        const forms = [formOf('f', [big, note])]
        const fields = { big: 'a'.repeat(300_000), note: 'bb' }
        const { page, now, patch } = start(forms, fields)
        await type(page, 'note', 'b')
        const result = await patch()
        const live = { id: 'w', title: 'T', form: 'f', fields }
        expect(await refusalOf(result, live, forms)).toBeNull()
        act(() => now().markFailed(result?.written ?? {}))
        await type(page, 'note', 'bbb')
        expect(await patch()).toBeNull()
    })

    it('is checked for a new record, and the error goes after the correction', async () => {
        const forms = [formOf('f', [big, note], [hideBig])]
        let create: Create | undefined
        const page = render(
            createElement(CreatePage, {
                forms,
                onRender: now => {
                    create = now
                },
            })
        )
        const submit = async () => {
            let result: unknown = null
            await act(async () => {
                result = await create?.submit()
            })
            return result
        }
        await type(page, 'title', 'T')
        await type(page, 'note', 'b'.repeat(9_000))
        await act(async () => create?.form.setValue('big', 'a'.repeat(255_000)))
        expect(await submit()).toBeNull()
        expect(errorOf(page, 'big')).toContain('The custom fields are too large')
        await type(page, 'note', 'b')
        expect(errorOf(page, 'big')).toBeNull()
        expect(await submit()).toMatchObject({ columns: { title: 'T' }, fields: { note: 'b' } })
    })
})

describe('a stored value above the limit of its field', () => {
    const long = 'a'.repeat(10_001)
    const table = field('rows', 'table', { columns: [{ key: 't', kind: 'text', label: 'Text' }] })
    const forms = [formOf('f', [note, table])]
    const rows = [
        { id: '1', t: long },
        { id: '2', t: 'x' },
    ]
    const live: Gadget = { id: 'w', title: 'T', form: 'f', fields: { note: long, rows } }

    it('stays when the user changes another row', async () => {
        const { now, patch } = start(forms, live.fields)
        await act(async () => now().form.setValue('rows.1.t' as string, 'y', { shouldDirty: true }))
        const result = await patch()
        expect(result?.fields).toEqual({ note: long, rows: [rows[0], { id: '2', t: 'y' }] })
        expect(await refusalOf(result, live, forms)).toBeNull()
    })

    it('is refused when the user changes it to another long one', async () => {
        const { now, patch } = start(forms, live.fields)
        await act(async () =>
            now().form.setValue('rows.0.t' as string, `${long}b`, { shouldDirty: true })
        )
        expect(await patch()).toBeNull()
    })

    it('has no error when the user only leaves its input', async () => {
        const { page } = start(forms, live.fields)
        await act(async () => {
            fireEvent.focus(inputOf(page, 'note'))
            fireEvent.blur(inputOf(page, 'note'))
        })
        expect(errorOf(page, 'note')).toBeNull()
        await type(page, 'note', `${long}b`)
        await act(async () => {
            fireEvent.blur(inputOf(page, 'note'))
        })
        expect(errorOf(page, 'note')).toBe('The note is too long: at most 10,000 characters')
    })
})

describe('a form that changes while a person types', () => {
    const LOST_SIZE =
        '"The size" is not a field of the form of this record now, so these changes were not saved.'
    const size = field('size', 'number')
    const wide = formOf('f', [note, size])
    const narrow = formOf('f', [note])
    const other = formOf('g', [note])
    const live: Gadget = { id: 'w', title: 'T', form: 'f', fields: { note: 'a', size: 1 } }

    it.each([
        ['an admin removed a field', { forms: [narrow] }, live, [narrow]],
        [
            'another person changed the form of the record',
            { record: { ...live, form: 'g' } },
            { ...live, form: 'g' },
            [wide, other],
        ],
    ])('keeps what the person typed, and saves it: %s', async (_, change, stored, formsNow) => {
        const { page, now, show, patch } = start([wide, other], live.fields)
        await type(page, 'size', '42')
        await type(page, 'note', 'typed')
        await type(page, 'title', 'New')

        // The save goes out before the change comes to this device
        const early = await patch()
        const refusal = await refusalOf(early, stored, formsNow)
        expect(refusal).not.toBeNull()
        await act(async () => now().onError(refusal, early))
        // The server knows only the key
        expect(refusal?.message).toContain('"size"')
        expect(aboveForm(page)).toContain(LOST_SIZE)
        expect(inputOf(page, 'note').value).toBe('typed')

        await act(async () => show(change))
        // No other place says that nothing is saved
        expect(aboveForm(page)).toContain(LOST_SIZE)
        expect(notices).toEqual([])
        expect(page.queryByTestId('form-field-size')).toBeNull()
        expect(inputOf(page, 'note').value).toBe('typed')
        expect(inputOf(page, 'title').value).toBe('New')
        const second = await patch()
        expect(aboveForm(page)).toBeNull()
        expect(notices).toEqual([LOST_CHANGE])
        expect(second?.columns).toEqual({ title: 'New' })
        expect(second?.fields).toEqual({ note: 'typed', size: 1 })
        expect(await refusalOf(second, stored, formsNow)).toBeNull()
        act(() => now().markSaved(second?.written ?? {}))
        await type(page, 'note', 'typed more')
        await patch()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it('shows the message until the next save when the change came before the refusal', async () => {
        const { page, now, show, patch } = start([wide], live.fields)
        await type(page, 'size', '42')
        await type(page, 'note', 'typed')
        const early = await patch()
        await act(async () => show({ forms: [narrow] }))
        const refusal = await refusalOf(early, live, [narrow])
        await act(async () => now().onError(refusal, early))
        expect(aboveForm(page)).toContain(LOST_SIZE)
        await type(page, 'note', 'typed more')
        expect(aboveForm(page)).toContain(LOST_SIZE)
        expect(notices).toEqual([])
        expect((await patch())?.fields).toEqual({ note: 'typed more', size: 1 })
        expect(aboveForm(page)).toBeNull()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it('says nothing of a change that a save on its way has, until the server refuses it', async () => {
        const { page, now, show, patch } = start([wide], live.fields)
        await type(page, 'size', '42')
        const early = await patch()
        await act(async () => show({ forms: [narrow] }))
        await type(page, 'note', 'typed')
        await patch()
        expect(notices).toEqual([])
        act(() => now().markFailed(early?.written ?? {}))
        await patch()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it('takes the message away when the live record has the value that the save lacked', async () => {
        const { page, now, show, patch } = start([narrow], live.fields)
        await type(page, 'note', 'typed')
        const early = await patch()
        const newer = { ...live, fields: { note: 'a', size: 2 } }
        const refusal = await refusalOf(early, newer, [narrow])
        await act(async () => now().onError(refusal, early))
        // No form of this page had the field, so there is only the key
        expect(aboveForm(page)).toContain('"size" is not a field of the form of this record now')
        await act(async () => show({ record: newer }))
        expect(aboveForm(page)).toBeNull()
        const second = await patch()
        expect(second?.fields).toEqual({ note: 'typed', size: 2 })
        expect(await refusalOf(second, newer, [narrow])).toBeNull()
        expect(notices).toEqual([])
    })

    it('says it of a value that the user took along to another form of a new record', async () => {
        let create: Create | undefined
        const element = (forms: Forms) =>
            createElement(CreatePage, {
                forms,
                onRender: now => {
                    create = now
                },
            })
        const second = (fields: object[]) => formOf('g', fields)
        const page = render(element([wide, second([note, size])]))
        await type(page, 'title', 'T')
        await type(page, 'size', '42')
        await act(async () => create?.switchForm('g'))
        await act(async () => page.rerender(element([wide, second([note])])))
        await act(async () => {
            await create?.submit()
        })
        expect(notices).toEqual([LOST_CHANGE])
    })

    const memo = field('memo', 'text')
    const fuller = formOf('f', [note, size, memo])

    it.each([
        ['no value', {}],
        ['null', { size: null, memo: null }],
        ['an empty text', { memo: '' }],
    ])('says nothing of a text and a number typed and cleared again: %s', async (_, stored) => {
        const { page, show, patch } = start([fuller], { note: 'a', ...stored })
        for (const [key, value] of Object.entries({ size: '42', memo: 'x' })) {
            await type(page, key, value)
            await type(page, key, '')
        }
        await act(async () => show({ forms: [narrow] }))
        await patch()
        expect(notices).toEqual([])
    })

    const sizeToggle = formOf('f', [note, field('size', 'toggle')])

    it.each([
        ['no value', {}],
        ['null', { size: null }],
    ])('says nothing of a toggle set on and off again: %s', async (_, stored) => {
        const { now, show, patch } = start([sizeToggle], { note: 'a', ...stored })
        for (const isOn of [true, false])
            await act(async () => now().form.setValue('size', isOn, { shouldDirty: true }))
        await act(async () => show({ forms: [narrow] }))
        await patch()
        expect(notices).toEqual([])
    })

    it.each([
        ['a toggle that was on, set off', sizeToggle, { size: true }, false],
        ['a toggle set on', sizeToggle, {}, true],
        ['a zero', wide, {}, 0],
    ])('says that the change is lost: %s', async (_, form, stored, value) => {
        const { now, show, patch } = start([form], { note: 'a', ...stored })
        await act(async () => now().form.setValue('size', value, { shouldDirty: true }))
        await act(async () => show({ forms: [narrow] }))
        await patch()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it('says that a stored value which the user cleared stays', async () => {
        const { page, show, patch } = start([wide], live.fields)
        await type(page, 'size', '')
        await act(async () => show({ forms: [narrow] }))
        await patch()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it('says nothing of an input of a new record that the user cleared again', async () => {
        let create: Create | undefined
        const element = (forms: Forms) =>
            createElement(CreatePage, {
                forms,
                onRender: now => {
                    create = now
                },
            })
        const page = render(element([fuller]))
        for (const [key, value] of Object.entries({ size: '42', memo: 'x' })) {
            await type(page, key, value)
            await type(page, key, '')
        }
        await act(async () => page.rerender(element([narrow])))
        await act(async () => {
            await create?.submit()
        })
        expect(notices).toEqual([])
    })

    it.each([
        ['in the same form', false],
        ['that went along to another form', true],
    ])('says nothing of a default that the user did not touch, %s', async (_, isSwitched) => {
        let create: Create | undefined
        const element = (forms: Forms) =>
            createElement(CreatePage, {
                forms,
                onRender: now => {
                    create = now
                },
            })
        const first = { id: 'f', definition: { ...wide.definition, defaults: { size: 5 } } }
        const page = render(element([first, formOf('g', [note, size])]))
        expect(inputOf(page, 'size').value).toBe('5')
        if (isSwitched) await act(async () => create?.switchForm('g'))
        expect(inputOf(page, 'size').value).toBe('5')
        await act(async () => page.rerender(element([narrow, other])))
        await act(async () => {
            await create?.submit()
        })
        expect(notices).toEqual([])
    })

    it('names a value that the form which the user chose does not have', async () => {
        let create: Create | undefined
        const forms = [wide, other]
        const onRender = (now: Create) => {
            create = now
        }
        const page = render(createElement(CreatePage, { forms, onRender }))
        await type(page, 'title', 'T')
        await type(page, 'size', '42')
        await act(async () => create?.switchForm('g'))
        await act(async () => {
            await create?.submit()
        })
        expect(notices).toEqual([lostChangeText('The size')])
    })

    it('says one time that the value of a new record was not saved', async () => {
        let create: Create | undefined
        const element = (forms: Forms) =>
            createElement(CreatePage, {
                forms,
                onRender: now => {
                    create = now
                },
            })
        const page = render(element([wide]))
        await type(page, 'title', 'T')
        await type(page, 'size', '42')
        const refusal = new FerrobaseError('rejected', 'text of the server', undefined, {
            reason: NOT_IN_FORM,
            field: 'fields.size',
        })
        await act(async () => create?.onError(refusal))
        await act(async () => page.rerender(element([narrow])))
        expect(create?.form.getFieldState('root').error?.message).toContain(LOST_SIZE)
        expect(notices).toEqual([])
        let result: unknown
        const submit = () =>
            act(async () => {
                result = await create?.submit()
            })
        await submit()
        expect(result).toMatchObject({ columns: { title: 'T' }, fields: {} })
        expect(create?.form.getFieldState('root').error).toBeUndefined()
        await submit()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it('says the same of a new record, until the live form comes', async () => {
        let create: Create | undefined
        const element = (forms: Forms) =>
            createElement(CreatePage, {
                forms,
                onRender: now => {
                    create = now
                },
            })
        const page = render(element([wide]))
        const refusal = new FerrobaseError('rejected', 'text of the server', undefined, {
            reason: NOT_IN_FORM,
            field: 'fields.size',
        })
        await act(async () => create?.onError(refusal))
        expect(create?.form.getFieldState('root').error?.message).toContain(LOST_SIZE)
        await act(async () => page.rerender(element([narrow])))
        expect(create?.form.getFieldState('root').error).toBeUndefined()
    })

    it('sends no value of the field when the change came first', async () => {
        const { page, show, patch } = start([wide], live.fields)
        await type(page, 'size', '42')
        await type(page, 'note', 'typed')
        await act(async () => show({ forms: [narrow] }))
        const result = await patch()
        expect(result?.fields).toEqual({ note: 'typed', size: 1 })
        expect(await refusalOf(result, live, [narrow])).toBeNull()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it.each([
        ['on its way', false],
        ['answered, and the live row is old', true],
    ])('has the values of the first save in the second: the first is %s', async (_, isAnswered) => {
        const { page, now, patch } = start([wide], live.fields)
        await type(page, 'note', 'typed')
        const first = await patch()
        if (isAnswered) act(() => now().markSaved(first?.written ?? {}))
        await type(page, 'size', '42')
        const second = await patch()
        expect(first?.fields).toEqual({ note: 'typed', size: 1 })
        expect(second?.fields).toEqual({ note: 'typed', size: 42 })
        const afterFirst = { ...live, fields: { note: 'typed', size: 1 } }
        expect(await refusalOf(first, live, [wide])).toBeNull()
        expect(await refusalOf(second, afterFirst, [wide])).toBeNull()
    })

    it('counts a save on its way in the size of the next one', async () => {
        const forms = [formOf('f', [big, note])]
        const { page, now, patch } = start(forms, { big: 'a'.repeat(248_000) })
        await type(page, 'note', 'b'.repeat(9_000))
        expect(await patch()).not.toBeNull()
        const longer = 'a'.repeat(255_000)
        await act(async () => now().form.setValue('big', longer, { shouldDirty: true }))
        expect(await patch()).toBeNull()
        expect(errorOf(page, 'big')).toContain('too large')
    })
})

describe('a field that leaves a form that saves by itself', () => {
    const wide = formOf('f', [field('note', 'textarea'), field('size', 'number')])
    const narrow = formOf('f', [field('note', 'textarea')])
    const live: Gadget = { id: 'w', title: 'T', form: 'f', fields: { note: 'a', size: 1 } }
    const LOST = '"The size" is not a field of the form of this record now'
    const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 20)))

    interface OpenSave {
        id: string
        fields: Record<string, unknown>
        end: () => void
        refuse: (error: unknown) => void
    }

    /** The page, after the user typed in `keys` and the first save went out. */
    async function startAuto(typed: Record<string, string>) {
        const saves: OpenSave[] = []
        let edit: Edit | undefined
        let shown = { forms: [wide], record: live }
        const element = () => {
            const { id } = shown.record
            return createElement(AutoEditPage, {
                ...shown,
                onRender: now => {
                    edit = now
                },
                save: ({ fields }) =>
                    new Promise<void>((end, refuse) => {
                        saves.push({ id, fields, end, refuse })
                    }),
            })
        }
        const page = render(element())
        // In one step, so that the first save has them all
        act(() => {
            for (const [key, value] of Object.entries(typed))
                fireEvent.change(inputOf(page, key), { target: { value } })
        })
        await settle()
        const error = new FerrobaseError('rejected', 'text of the server', undefined, {
            reason: NOT_IN_FORM,
            field: 'fields.size',
        })
        return {
            page,
            saves,
            show: async (next: Partial<typeof shown>) => {
                shown = { ...shown, ...next }
                await act(async () => page.rerender(element()))
                await settle()
            },
            /** As the mutation of a host: its `onError` comes before the end of the save. */
            refuseLast: async () => {
                await act(async () => {
                    edit?.onError(error)
                    saves.at(-1)?.refuse(error)
                })
                await settle()
            },
            /** With no form to show the error. */
            refuseLeft: async () => {
                await act(async () => saves.at(-1)?.refuse(error))
                await settle()
            },
        }
    }
    const sentBy = (saves: OpenSave[]) => saves.map(({ id, fields }) => [id, fields])
    const both = { note: 'typed', size: '42' }
    const FIRST = ['w', { note: 'typed', size: 42 }]
    const SECOND = ['w', { note: 'typed', size: 1 }]

    it('sends the other changes by itself when the live form comes, and then the message goes', async () => {
        const { page, saves, show, refuseLast } = await startAuto(both)
        await refuseLast()
        expect(aboveForm(page)).toContain(LOST)
        expect(sentBy(saves)).toEqual([FIRST])
        expect(notices).toEqual([])
        await show({ forms: [narrow] })
        expect(sentBy(saves)).toEqual([FIRST, SECOND])
        expect(aboveForm(page)).toBeNull()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it('says nothing when the user did not change the lost field', async () => {
        const { page, saves, show, refuseLast } = await startAuto({ note: 'typed' })
        await refuseLast()
        expect(aboveForm(page)).toContain(LOST)
        await show({ forms: [narrow] })
        expect(saves).toHaveLength(2)
        expect(aboveForm(page)).toBeNull()
        expect(notices).toEqual([])
    })

    it('sends them one time only, and then waits for the user', async () => {
        const { page, saves, show, refuseLast } = await startAuto(both)
        await refuseLast()
        await show({ forms: [narrow] })
        await refuseLast()
        expect(aboveForm(page)).toContain(LOST)
        // The cause of the second refusal goes too
        await show({ record: { ...live, fields: { note: 'a', size: 2 } } })
        expect(saves).toHaveLength(2)
        expect(aboveForm(page)).toContain(LOST)
        await type(page, 'note', 'typed more')
        await settle()
        expect(sentBy(saves).at(-1)).toEqual(['w', { note: 'typed more', size: 2 }])
        expect(aboveForm(page)).toBeNull()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it('sends nothing when the user changed only the lost field', async () => {
        const { page, saves, show, refuseLast } = await startAuto({ size: '42' })
        await refuseLast()
        expect(aboveForm(page)).toContain(LOST)
        await show({ forms: [narrow] })
        expect(saves).toHaveLength(1)
        expect(aboveForm(page)).toBeNull()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it('sends them when the live form came during the save', async () => {
        const { page, saves, show, refuseLast } = await startAuto(both)
        await show({ forms: [narrow] })
        expect(sentBy(saves)).toEqual([FIRST])
        expect(notices).toEqual([])
        await refuseLast()
        expect(sentBy(saves)).toEqual([FIRST, SECOND])
        expect(aboveForm(page)).toBeNull()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it('sends them also when the user then left the record', async () => {
        const { page, saves, show, refuseLeft } = await startAuto(both)
        await show({ forms: [narrow] })
        await show({ record: { ...live, id: 'next', fields: { note: 'other' } } })
        await refuseLeft()
        expect(sentBy(saves)).toEqual([FIRST, SECOND])
        expect(inputOf(page, 'note').value).toBe('other')
        expect(aboveForm(page)).toBeNull()
        expect(notices).toEqual([LOST_CHANGE])
    })

    it('sends them one time when the user leaves the record while they go out', async () => {
        const { saves, show, refuseLast } = await startAuto(both)
        await refuseLast()
        await show({ forms: [narrow] })
        await show({ record: { ...live, id: 'next', fields: { note: 'other' } } })
        await act(async () => saves.at(-1)?.end())
        await settle()
        expect(sentBy(saves)).toEqual([FIRST, SECOND])
        expect(notices).toEqual([LOST_CHANGE])
    })
})
