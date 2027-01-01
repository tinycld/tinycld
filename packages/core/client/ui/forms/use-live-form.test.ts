// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { act, renderHook, waitFor } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { fieldNotesOf } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { useController, z } from '@tinycld/core/client/ui/form'
import { UNANSWERED_SAVE_MS } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useLiveForm } from './use-live-form'

const schema = z.object({
    name: z.string().trim().min(1, 'Enter a name'),
    about: z.string().max(20, 'This is too long'),
    days: z.number(),
})
type Values = z.infer<typeof schema>

const ROW: Values = { name: 'Gears', about: 'Old text', days: 30 }

let notices: ErrorNotice[] = []
let stopNotices = () => {}
beforeEach(() => {
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})
afterEach(() => stopNotices())

interface Props {
    name: string
    values: Values | undefined
}

function open(first: Props = { name: 'row-1', values: ROW }) {
    let props = first
    const hook = renderHook(
        ({ name, values }: Props) => {
            const live = useLiveForm({ schema, name, values })
            // As an input does; `about` has none
            live.form.register('name')
            live.form.register('days')
            // As a field on the screen: react-hook-form tells only what is read
            return { ...live, errors: live.form.formState.errors }
        },
        { initialProps: first }
    )
    const control = hook.result.current.form.control
    return {
        now: () => hook.result.current,
        shown: () => hook.result.current.form.getValues(),
        note: (field: keyof Values) => fieldNotesOf(control, field)?.theirs?.value,
        /** The live query gives other values. */
        row: (change: Partial<Values>) => {
            props = { ...props, values: { ...(props.values ?? ROW), ...change } }
            act(() => hook.rerender(props))
        },
        props: (next: Props) => {
            props = next
            act(() => hook.rerender(next))
        },
        type: (field: keyof Values, value: string | number) =>
            act(() => hook.result.current.form.setValue(field, value, { shouldDirty: true })),
        changes: () => act(() => hook.result.current.changes()),
        unmount: hook.unmount,
    }
}
type Page = ReturnType<typeof open>

async function changesOf(page: Page) {
    const changes = await page.changes()
    if (!changes) throw new Error('The form gave no changes')
    return changes
}

const refusal = () => new FerrobaseError('forbidden', 'You cannot change this')

it('a field that the user did not change follows the row', () => {
    const page = open()
    page.type('name', 'Cogs')
    page.row({ about: 'New text' })
    expect(page.shown()).toEqual({ name: 'Cogs', about: 'New text', days: 30 })
    expect(page.note('about')).toBeUndefined()
})

it('a changed field stays as typed, and a note has the other value', async () => {
    const page = open()
    page.type('name', 'Cogs')
    page.row({ name: 'Nuts' })
    expect(page.shown().name).toBe('Cogs')
    expect(page.note('name')).toBe('Nuts')
    expect(await page.changes()).toEqual({ name: 'Cogs' })
})

it('a typed value equal to the row is no change, and the field follows the row again', async () => {
    const page = open()
    page.type('name', 'Cogs')
    page.row({ name: 'Cogs' })
    expect(page.now().isDirty).toBe(false)
    page.row({ name: 'Nuts' })
    expect(page.shown().name).toBe('Nuts')
    expect(page.note('name')).toBeUndefined()
    page.type('days', 7)
    expect(await page.changes()).toEqual({ days: 7 })
})

it('a save has only the changed fields, and nothing when nothing changed', async () => {
    const page = open()
    expect(await page.changes()).toEqual({})
    page.type('days', 7)
    page.row({ about: 'New text' })
    expect(await page.changes()).toEqual({ days: 7 })
})

it('a field that is typed during the save stays a change', async () => {
    const page = open()
    page.type('name', 'Cogs')
    const changes = await changesOf(page)
    page.row(changes)
    page.type('about', 'During the save')
    page.type('name', 'Cogs 2')
    act(() => page.now().markSaved(changes))
    expect(page.shown()).toEqual({ name: 'Cogs 2', about: 'During the save', days: 30 })
    expect(page.now().isDirty).toBe(true)
    expect(page.note('name')).toBeUndefined()
    expect(await page.changes()).toEqual({ name: 'Cogs 2', about: 'During the save' })
})

it('after a save the form is clean, also when the row comes later', async () => {
    const page = open()
    page.type('name', 'Cogs')
    const changes = await changesOf(page)
    act(() => page.now().markSaved(changes))
    expect(page.now().isDirty).toBe(false)
    expect(page.shown().name).toBe('Cogs')
    page.row({ name: 'Cogs' })
    expect(page.now().isDirty).toBe(false)
    page.row({ name: 'Nuts' })
    expect(page.shown().name).toBe('Nuts')
})

it('after a refused save each typed value is still a change', async () => {
    const page = open()
    page.type('name', 'Cogs')
    const changes = await changesOf(page)
    // The store shows the write at once, and takes it back with the refusal
    page.row(changes)
    expect(page.now().isDirty).toBe(true)
    page.row({ name: 'Gears' })
    act(() => page.now().onError(refusal(), changes))
    expect(page.shown().name).toBe('Cogs')
    expect(page.now().isDirty).toBe(true)
    expect(page.note('name')).toBeUndefined()
    expect(notices.map(({ body }) => body)).toEqual(['You cannot change this'])
    expect(await page.changes()).toEqual({ name: 'Cogs' })
})

it.each([
    'before',
    'after',
])('after a save that stored only a part, the old value is a change, with the row %s the error', async when => {
    const page = open()
    page.type('name', 'Cogs')
    page.type('days', 7)
    const changes = await changesOf(page)
    if (when === 'before') page.row({ name: 'Cogs' })
    act(() => page.now().onPartError(refusal(), changes))
    if (when === 'after') page.row({ name: 'Cogs' })
    expect(notices.map(({ body }) => body)).toEqual(['You cannot change this'])
    // The limit of the save is a timer of 0 ms, which runs before a person can type
    await act(() => new Promise(resolve => setTimeout(resolve, 10)))
    page.type('name', 'Gears')
    expect(await page.changes()).toEqual({ name: 'Gears', days: 7 })
})

const noAnswer = () => new FerrobaseError('unknown_outcome', 'the write may or may not be stored')

it('after a lost answer, a row that keeps the saved value has it: the old value is a change again', async () => {
    const page = open()
    page.type('days', 7)
    const changes = await changesOf(page)
    page.row({ days: 7 })
    act(() => page.now().onError(noAnswer(), changes))
    await waitFor(() => expect(page.now().isDirty).toBe(false))
    page.type('days', 30)
    expect(page.now().isDirty).toBe(true)
    expect(await page.changes()).toEqual({ days: 30 })
})

it('after a lost answer, the typed value stays a change when the store takes it back', async () => {
    const page = open()
    page.type('name', 'Cogs')
    const changes = await changesOf(page)
    page.row({ name: 'Cogs' })
    act(() => page.now().onError(noAnswer(), changes))
    page.row({ name: 'Gears' })
    expect(page.shown().name).toBe('Cogs')
    expect(page.now().isDirty).toBe(true)
    // The row comes later
    page.row({ name: 'Cogs' })
    expect(page.now().isDirty).toBe(false)
    page.type('name', 'Gears')
    expect(await page.changes()).toEqual({ name: 'Gears' })
})

/** A save of the name `Cogs` gets no answer, and the store takes it back. */
async function loseSave(page: Page) {
    page.type('name', 'Cogs')
    const changes = await changesOf(page)
    page.row({ name: 'Cogs' })
    page.row({ name: 'Gears' })
    act(() => page.now().onError(noAnswer(), changes))
}

it('after a lost answer, the old value is a change, and the save sends it', async () => {
    const page = open()
    await loseSave(page)
    page.type('name', 'Gears')
    expect(page.now().isDirty).toBe(true)
    const changes = await changesOf(page)
    expect(changes).toEqual({ name: 'Gears' })
    let isClean = false
    act(() => {
        isClean = page.now().markSaved(changes).isClean
    })
    expect(isClean).toBe(true)
    expect(page.now().isDirty).toBe(false)
    page.row({ name: 'Nuts' })
    expect(page.shown().name).toBe('Nuts')
})

it('after a lost answer, a dialog with the old value does not close with nothing sent', async () => {
    const page = open()
    page.type('about', 'New text')
    const other = await changesOf(page)
    await loseSave(page)
    page.type('name', 'Gears')
    expect(page.now().markSaved(other).isClean).toBe(false)
})

it('after a lost answer, the typed old value stays when the row comes with the sent one', async () => {
    const page = open()
    await loseSave(page)
    page.type('name', 'Gears')
    page.row({ about: 'New text' })
    page.row({ name: 'Cogs' })
    expect(page.shown().name).toBe('Gears')
    expect(page.now().isDirty).toBe(true)
    expect(page.note('name')).toBeUndefined()
    expect(await page.changes()).toEqual({ name: 'Gears' })
})

it.each([
    'Cogs',
    'Gears',
])('after a lost answer, "%s" stays with a note when another person writes the field', async typed => {
    const page = open()
    await loseSave(page)
    page.type('name', typed)
    page.row({ name: 'Nuts' })
    expect(page.shown().name).toBe(typed)
    expect(page.note('name')).toBe('Nuts')
    expect(await page.changes()).toEqual({ name: typed })
})

it('a third value after a lost answer has no note about the own save', async () => {
    const page = open()
    await loseSave(page)
    page.type('name', 'Bolts')
    page.row({ name: 'Cogs' })
    expect(page.shown().name).toBe('Bolts')
    expect(page.note('name')).toBeUndefined()
    expect(await page.changes()).toEqual({ name: 'Bolts' })
})

it('after a lost answer, the sent value with a space that the schema removes goes out', async () => {
    const page = open()
    await loseSave(page)
    page.type('name', ' Cogs ')
    expect(await page.changes()).toEqual({ name: 'Cogs' })
})

it('after a lost answer, no time takes the typed old value away', async () => {
    vi.useFakeTimers()
    try {
        const page = open()
        await loseSave(page)
        page.type('name', 'Gears')
        act(() => vi.advanceTimersByTime(2 * UNANSWERED_SAVE_MS))
        expect(page.now().isDirty).toBe(true)
        page.row({ name: 'Cogs' })
        expect(page.shown().name).toBe('Gears')
        expect(page.now().isDirty).toBe(true)
    } finally {
        vi.useRealTimers()
    }
})

it('the old value that the user types before the lost answer stays too', async () => {
    const page = open()
    page.type('name', 'Cogs')
    const changes = await changesOf(page)
    page.row({ name: 'Cogs' })
    page.type('name', 'Gears')
    act(() => page.now().onError(noAnswer(), changes))
    // The row came during the save, so the store does not go back
    await act(() => new Promise(resolve => setTimeout(resolve, 10)))
    expect(page.shown().name).toBe('Gears')
    expect(page.now().isDirty).toBe(true)
})

it('the row goes away: the text stays, and a save says so', async () => {
    const page = open()
    page.type('name', 'Cogs')
    page.props({ name: 'row-1', values: undefined })
    expect(page.shown().name).toBe('Cogs')
    expect(page.now().isDirty).toBe(true)
    expect(await page.changes()).toBeNull()
    expect(notices.map(({ body }) => body)).toEqual([
        'Another person deleted this. Your changes were not saved.',
    ])
    expect(page.shown().name).toBe('Cogs')
})

it('another name is another row: nothing of the first one shows', async () => {
    const page = open()
    page.type('name', 'Cogs')
    page.row({ name: 'Nuts' })
    page.props({ name: 'row-2', values: undefined })
    expect(page.shown().name ?? '').toBe('')
    expect(page.note('name')).toBeUndefined()
    expect(page.now().isDirty).toBe(false)
    page.props({ name: 'row-2', values: { name: 'Bolts', about: '', days: 1 } })
    expect(page.shown()).toEqual({ name: 'Bolts', about: '', days: 1 })
    expect(page.note('name')).toBeUndefined()
    expect(page.now().isDirty).toBe(false)
    expect(await page.changes()).toEqual({})
})

it('a refusal of the row before is a message, and no error of a field of the next one', async () => {
    const page = open()
    page.type('name', 'Cogs')
    const changes = await changesOf(page)
    page.props({ name: 'row-2', values: { name: 'Bolts', about: '', days: 1 } })
    const late = new FerrobaseError('validation', 'Too long', undefined, { field: 'name' })
    act(() => page.now().onError(late, changes))
    expect(page.now().errors).toEqual({})
    expect(page.shown().name).toBe('Bolts')
    expect(notices).toHaveLength(1)
})

it('the values come after the first render', () => {
    const page = open({ name: 'row-1', values: undefined })
    expect(page.now().isDirty).toBe(false)
    page.props({ name: 'row-1', values: ROW })
    expect(page.shown()).toEqual(ROW)
    expect(page.now().isDirty).toBe(false)
    expect(page.note('name')).toBeUndefined()
})

it('a save before the values are there says so', async () => {
    const page = open({ name: 'row-1', values: undefined })
    expect(await page.changes()).toBeNull()
    expect(notices.map(({ body }) => body)).toEqual(['This is not loaded yet. Try again.'])
})

it('the save has the value of the schema, and the form shows it', async () => {
    const page = open()
    page.type('name', '  Cogs ')
    const changes = await changesOf(page)
    expect(changes).toEqual({ name: 'Cogs' })
    expect(page.shown().name).toBe('Cogs')
    act(() => page.now().markSaved(changes))
    page.row({ name: 'Cogs' })
    expect(page.now().isDirty).toBe(false)
    page.type('name', 'Cogs  ')
    expect(await page.changes()).toEqual({})
    expect(page.now().isDirty).toBe(false)
})

it('a stored value that the schema would change is no change of the user', async () => {
    const page = open({ name: 'row-1', values: { ...ROW, name: ' Gears ' } })
    page.type('days', 7)
    expect(await page.changes()).toEqual({ days: 7 })
    expect(page.shown().name).toBe(' Gears ')
})

it('a wrong value stops the save, and the field has the error', async () => {
    const page = open()
    page.type('name', ' ')
    expect(await page.changes()).toBeNull()
    expect(page.now().errors.name?.message).toBe('Enter a name')
    expect(page.shown().name).toBe(' ')
    expect(page.now().isDirty).toBe(true)
    expect(notices).toEqual([])
})

it('a wrong value of a field with no input stops the save with a message', async () => {
    const about = 'A stored text that is too long'
    const page = open({ name: 'row-1', values: { ...ROW, about } })
    page.type('days', 7)
    expect(await page.changes()).toBeNull()
    expect(notices.map(({ body }) => body)).toEqual(['About: This is too long'])
    // An input that went off the screen shows nothing either
    const { control } = page.now().form
    const input = renderHook(() => useController({ control, name: 'about' }))
    expect(await page.changes()).toBeNull()
    expect(notices).toHaveLength(1)
    input.unmount()
    expect(await page.changes()).toBeNull()
    expect(notices).toHaveLength(2)
})

it('the end of a save tells if a dialog can close', async () => {
    const page = open()
    /** Read in the same moment, before a render: a caller has no other time. */
    const end = (changes: Partial<Values>) => {
        let isClean: boolean | undefined
        act(() => {
            isClean = page.now().markSaved(changes).isClean
        })
        expect(isClean).toBe(!page.now().isDirty)
        return isClean
    }
    page.type('name', 'Cogs')
    const first = await changesOf(page)
    page.row(first)
    page.type('about', 'During the save')
    expect(end(first)).toBe(false)
    const second = await changesOf(page)
    expect(second).toEqual({ about: 'During the save' })
    // The answer can come before the row
    expect(end(second)).toBe(true)
    expect(end(await changesOf(page))).toBe(true)
})

it('the end of a save of the row before does not close the dialog of the next row', async () => {
    const page = open()
    page.type('name', 'Cogs')
    const changes = await changesOf(page)
    page.props({ name: 'row-2', values: { name: 'Bolts', about: '', days: 1 } })
    expect(page.now().markSaved(changes).isClean).toBe(false)
})

it('the end of a save after the dialog is gone closes nothing', async () => {
    const page = open()
    page.type('name', 'Cogs')
    const changes = await changesOf(page)
    page.unmount()
    expect(page.now().markSaved(changes).isClean).toBe(false)
})

it('an object that is not from changes() is a defect of the caller', async () => {
    const page = open()
    page.type('name', 'Cogs')
    const changes = await changesOf(page)
    expect(() => page.now().markSaved({ ...changes })).toThrow('changes()')
    // Nobody can tell which save it was, so each open one counts as refused
    act(() => page.now().onError(refusal(), { ...changes }))
    expect(page.now().isDirty).toBe(true)
})
