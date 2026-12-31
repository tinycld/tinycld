// @vitest-environment happy-dom
//
// A submit with a bad value brings the user to the first bad field. The focus comes from React Hook Form, so this test
// fails when an input of the kit does not give it its control.
import { act, cleanup, render, screen } from '@testing-library/react'
import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import {
    ButtonGroup,
    MultiSelectInput,
    NumberInput,
    RadioInput,
    SelectInput,
    TextAreaInput,
    TextInput,
    Toggle,
    useFieldArray,
    useForm,
    z,
    zodResolver,
} from '@tinycld/core/client/ui/form'
import { FieldCellContext } from '@tinycld/core/client/ui/form/use-field-focus'
import { TableField } from '@tinycld/core/client/ui/forms/fields/TableField'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import type { HostTableColumn } from '@tinycld/core/shared/lib/forms/definition'
import { type ReactNode, useRef } from 'react'
import { type Control, set, type UseFormReturn, useFormState } from 'react-hook-form'
import { AccessibilityInfo, Platform, View, type ViewInstance } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

const webOS = Platform.OS

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    Platform.OS = webOS
})

const BAD = 'This value is bad'
/** The check of a submit waits for it, so that a test can see the form while it is busy. */
let checked: Promise<void> | undefined
const schema = z.object({
    first: z.string(),
    bad: z.unknown().refine(async () => {
        await checked
        return false
    }, BAD),
    last: z.string().min(1),
})

type Values = Record<string, unknown>
type Draw = (control: Control<Values>) => ReactNode

let form: UseFormReturn<Values>

function Form({ draw, value }: { draw: Draw; value: unknown }) {
    form = useForm<Values>({
        resolver: zodResolver(schema) as never,
        defaultValues: { first: 'good', bad: value, last: '' },
    })
    const { control } = form
    return h(
        KeyboardScrollView,
        { testID: 'page' },
        h(TextInput<Values>, { control, name: 'first', label: 'First' }),
        draw(control),
        h(TextInput<Values>, { control, name: 'last', label: 'Last' })
    )
}

const show = (draw: Draw, value: unknown) =>
    render(h(GestureHandlerRootView, null, h(OverlayProvider, null, h(Form, { draw, value }))))

async function submit(): Promise<void> {
    await act(async () => {
        await form.handleSubmit(() => {})()
        // React Hook Form gives the focus one time more in a later task
        await new Promise(resolve => setTimeout(resolve, 5))
    })
}

const options = [
    { label: 'One', value: 'one' },
    { label: 'Two', value: 'two' },
]
const field = { name: 'bad', label: 'Bad' }

const inputs: [name: string, value: unknown, draw: Draw, focused: () => HTMLElement][] = [
    [
        'TextInput',
        '',
        control => h(TextInput<Values>, { control, ...field }),
        () => screen.getByTestId('bad'),
    ],
    [
        'TextAreaInput',
        '',
        control => h(TextAreaInput<Values>, { control, ...field }),
        () => screen.getByTestId('bad'),
    ],
    [
        'NumberInput',
        1,
        control => h(NumberInput<Values>, { control, ...field }),
        () => screen.getByRole('textbox', { name: 'Bad' }),
    ],
    [
        'SelectInput',
        'one',
        control => h(SelectInput<Values>, { control, ...field, options, testID: 'bad' }),
        () => screen.getByTestId('bad'),
    ],
    [
        'Toggle',
        false,
        control => h(Toggle<Values>, { control, ...field }),
        () => screen.getByRole('switch'),
    ],
    [
        'ButtonGroup',
        'two',
        control => h(ButtonGroup<Values>, { control, ...field, options }),
        () => screen.getByRole('radio', { name: 'Two' }),
    ],
    [
        'RadioInput with no choice',
        null,
        control => h(RadioInput<Values>, { control, ...field, options }),
        () => screen.getByRole('radio', { name: 'One' }),
    ],
    [
        'MultiSelectInput',
        ['two'],
        control => h(MultiSelectInput<Values>, { control, ...field, options }),
        () => screen.getByRole('checkbox', { name: 'One' }),
    ],
]

test.each(
    inputs
)('a refused submit gives the focus to a bad %s', async (_name, value, draw, focused) => {
    show(draw, value)
    await submit()
    expect(document.activeElement).toBe(focused())
})

// `reset` forgets the control of each field, and React does not give a ref again
test('a refused submit gives the focus also after a reset of the form', async () => {
    show(control => h(TextInput<Values>, { control, ...field }), '')
    act(() => form.reset({ first: 'good', bad: 'other', last: '' }))
    await submit()
    expect(document.activeElement).toBe(screen.getByTestId('bad'))
})

const columns: HostTableColumn[] = [
    { key: 'item', label: 'Item', kind: 'text', required: false, hidden: false },
    { key: 'done', label: 'Done', kind: 'toggle', required: false, hidden: false },
]

/** A table of two lines. `path` is the wrong cell, or the table itself. */
async function submitTable(path: string): Promise<void> {
    const rows = [
        { id: 'a', item: 'one', done: false },
        { id: 'b', item: 'two', done: false },
    ]
    function Table() {
        const cellRef = useRef<ViewInstance>(null)
        form = useForm<Values>({
            defaultValues: { lines: rows },
            resolver: (values => {
                const errors = {}
                set(errors, path, { type: 'custom', message: BAD })
                return { values, errors }
            }) as never,
        })
        const table = h(TableField, {
            ui: null,
            name: 'lines',
            label: 'Lines',
            columns,
            control: form.control,
            getValues: form.getValues,
            mode: 'edit',
            containerWidth: 900,
            computedRows: undefined,
            isHostTable: false,
            testID: 'lines',
            isInvalid: false,
        })
        return h(View, { ref: cellRef }, h(FieldCellContext, { value: cellRef }, table))
    }
    render(h(GestureHandlerRootView, null, h(OverlayProvider, null, h(Table))))
    await submit()
}

test('a refused submit gives the focus to the wrong cell of a table', async () => {
    await submitTable('lines.1.done')
    expect(document.activeElement).toBe(screen.getAllByRole('switch')[1])
})

test('a refused submit gives the focus to the first control of a table that is wrong itself', async () => {
    await submitTable('lines')
    expect(screen.getByTestId('lines').contains(document.activeElement)).toBe(true)
})

test('the ref of the caller still gets the input', () => {
    const inputRef = { current: null }
    show(control => h(TextInput<Values>, { control, ...field, inputRef }), '')
    expect(inputRef.current).toBe(screen.getByTestId('bad'))
})

/** A form that shows one of two fields, as the panel of a builder does. The fields in `bad` are wrong. */
function showOneOf(bad: string[]) {
    function Panel({ name, id }: { name: string; id: string }) {
        form = useForm<Values>({
            defaultValues: { a: '', b: '' },
            resolver: (() => ({
                values: {},
                errors: Object.fromEntries(bad.map(key => [key, { type: 'custom', message: BAD }])),
            })) as never,
        })
        return h(TextInput<Values>, { key: id, control: form.control, name, testID: 'shown' })
    }
    const view = render(h(Panel, { name: 'a', id: 'one' }))
    return (name: string, id: string) => view.rerender(h(Panel, { name, id }))
}

test('a bad field that left the screen does not stop the focus of the next one', async () => {
    const change = showOneOf(['a', 'b'])
    change('b', 'two')
    await submit()
    expect(document.activeElement).toBe(screen.getByTestId('shown'))
})

test('an input that got another name takes no focus for the old one', async () => {
    const change = showOneOf(['a'])
    change('b', 'one')
    await submit()
    expect(document.activeElement).toBe(document.body)
})

type List = ReturnType<typeof useFieldArray<{ rows: { name: string }[] }, 'rows'>>
const adds: [name: string, add: (list: List) => void][] = [
    ['append', list => list.append({ name: 'b' })],
    ['prepend', list => list.prepend({ name: 'b' })],
    ['insert', list => list.insert(1, { name: 'b' })],
]

test.each(adds)('a new row of a list takes no focus: %s', async (_name, addTo) => {
    let add = () => {}
    function Rows() {
        const { control } = useForm({ defaultValues: { rows: [{ name: 'a' }] } })
        const list = useFieldArray({ control, name: 'rows' })
        add = () => addTo(list)
        return list.fields.map((row, index) =>
            h(TextInput<never>, {
                key: row.id,
                control: control as never,
                name: `rows.${index}.name` as never,
            })
        )
    }
    render(h(Rows))
    await act(async () => add())
    expect(screen.getAllByRole('textbox')).toHaveLength(2)
    expect(document.activeElement).toBe(document.body)
})

// The field is at 200 in the page, and the user scrolled below it
test.each([
    'ios',
    'android',
] as const)('on %s, a refused submit scrolls up to a field that has the focus', async os => {
    setOS(os)
    Object.assign(AccessibilityInfo, { announceForAccessibilityWithOptions: () => {} })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement
    ) {
        return this.tagName === 'INPUT'
            ? new DOMRect(0, -200, 400, 48)
            : new DOMRect(0, 100, 400, 700)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
        this: HTMLElement
    ) {
        return this.tagName === 'INPUT' ? 48 : 700
    })
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
        this: HTMLElement
    ) {
        return this.tagName === 'INPUT' ? 200 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400)
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scroll').mockImplementation(() => {})
    show(control => h(TextInput<Values>, { control, ...field }), '')
    act(() => screen.getByTestId('bad').focus())
    expect(scrolled).not.toHaveBeenCalled()
    await submit()
    // Less the room for the label
    await vi.waitFor(() =>
        expect(scrolled).toHaveBeenCalledWith(expect.objectContaining({ top: 160 }))
    )
})

/**
 * As React Native: it remembers the last input that it focused, also when the phone refused that, and does not try again.
 * Android gives the focus before the changes of the same frame, so what counts is the lock of the last frame.
 */
function focusAsPhone(input: () => HTMLElement): void {
    const focus = HTMLElement.prototype.focus
    let last: HTMLElement | null = null
    let isDrawnLocked = false
    // Reanimated makes `requestAnimationFrame` a timer in a test, and `cancelAnimationFrame` does not stop that
    let isOver = false
    requestAnimationFrame(function draw() {
        if (isOver) return
        isDrawnLocked = (input() as HTMLInputElement).readOnly
        requestAnimationFrame(draw)
    })
    onTestFinished(() => {
        isOver = true
    })
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement) {
        if (last === this) return
        last = this
        if (!isDrawnLocked) focus.call(this)
    })
}

const drawn = () =>
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

const lockable: [name: string, draw: (control: Control<Values>, isBusy: boolean) => ReactNode][] = [
    [
        'TextInput',
        (control, isBusy) => h(TextInput<Values>, { control, ...field, editable: !isBusy }),
    ],
    [
        'TextAreaInput',
        (control, isBusy) => h(TextAreaInput<Values>, { control, ...field, editable: !isBusy }),
    ],
    [
        'NumberInput',
        (control, isBusy) => h(NumberInput<Values>, { control, ...field, disabled: isBusy }),
    ],
]

test.each(
    lockable
)('on a phone, a refused submit gives the focus to an input that is locked while the form is busy: %s', async (_name, draw) => {
    setOS('ios')
    Object.assign(AccessibilityInfo, { announceForAccessibilityWithOptions: () => {} })
    const Busy = ({ control }: { control: Control<Values> }) =>
        draw(control, useFormState({ control }).isSubmitting)
    const check = Promise.withResolvers<void>()
    checked = check.promise
    show(control => h(Busy, { control }), '')
    const input = screen.getByRole('textbox', { name: 'Bad' })
    focusAsPhone(() => input)
    let submitted: Promise<void> | undefined
    await act(async () => {
        submitted = form.handleSubmit(() => {})()
    })
    expect(input).toHaveProperty('readOnly', true)
    await drawn()
    await act(async () => {
        check.resolve()
        await submitted
    })
    expect(input).toHaveProperty('readOnly', false)
    await vi.waitFor(() => expect(document.activeElement).toBe(input))
})

test('on a phone, a refused submit moves the cursor of a screen reader to a choice', async () => {
    setOS('ios')
    const told = vi.fn()
    Object.assign(AccessibilityInfo, {
        sendAccessibilityEvent: told,
        announceForAccessibilityWithOptions: () => {},
    })
    show(control => h(Toggle<Values>, { control, ...field }), false)
    await submit()
    await vi.waitFor(() => expect(told).toHaveBeenCalledWith(screen.getByRole('switch'), 'focus'))
})
