// For `live-row.test.ts` and `use-live-form-model.test.ts`. The name of the file makes Vitest run the React Compiler on
// it, as the build of the app does on each file.
import { TextAreaInput, TextInput, z } from '@tinycld/core/client/ui/form'
import { type LiveValues, useLiveForm } from './use-live-form'

// A row can lack `d`, and the form can have null for it, as a choice that the user takes away does
const schema = z.object({
    a: z.string().trim(),
    b: z.string(),
    c: z.string(),
    d: z.string().nullish(),
    // The ids of files, with no input of its own here
    files: z.array(z.string()).optional(),
})
type Values = z.infer<typeof schema>
export type RowValues = LiveValues<Values>

export type LiveRow = ReturnType<typeof useLiveForm<Values>>

export type Order = readonly ('a' | 'c' | 'd')[]

export interface RowPageProps {
    name: string
    values: RowValues | undefined
    /** The fields of the inputs of one line. In another order, each input draws another field and stays mounted. */
    order?: Order
    onRender: (live: LiveRow) => void
}

const ORDER: Order = ['a', 'c', 'd']

/** The form over one row, which stays when it goes to another row. The labels of its inputs are the names of the fields. */
export function RowPage({ name, values, order = ORDER, onRender }: RowPageProps) {
    const live = useLiveForm({ schema, name, values })
    onRender(live)
    const { control } = live.form
    const [first, second, third] = order
    return (
        <>
            <TextInput control={control} name={first} label={first} />
            <TextInput control={control} name={second} label={second} />
            <TextInput control={control} name={third} label={third} />
            <TextAreaInput control={control} name="b" label="b" />
        </>
    )
}
