// For `live-row.test.ts` and `use-live-form-model.test.ts`. The name of the file makes Vitest run the React Compiler on
// it, as the build of the app does on each file.
import { TextAreaInput, TextInput, z } from '@tinycld/core/client/ui/form'
import { useLiveForm } from './use-live-form'

const schema = z.object({ a: z.string().trim(), b: z.string(), c: z.string() })
export type RowValues = z.infer<typeof schema>

export type LiveRow = ReturnType<typeof useLiveForm<RowValues>>

export interface RowPageProps {
    name: string
    values: RowValues | undefined
    onRender: (live: LiveRow) => void
}

/** The form over one row, which stays when it goes to another row. The labels of its inputs are the names of the fields. */
export function RowPage({ name, values, onRender }: RowPageProps) {
    const live = useLiveForm({ schema, name, values })
    onRender(live)
    const { control } = live.form
    return (
        <>
            <TextInput control={control} name="a" label="a" />
            <TextAreaInput control={control} name="b" label="b" />
            <TextInput control={control} name="c" label="c" />
        </>
    )
}
