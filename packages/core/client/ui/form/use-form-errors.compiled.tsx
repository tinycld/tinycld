// For `use-form-errors.test.ts`. The name of the file makes Vitest run the React Compiler on it, as the build of the app
// does on each file.
import type { Control, FieldErrors } from 'react-hook-form'
import { useFormState } from 'react-hook-form'
import { Text } from 'react-native'
import { useFormErrors } from './use-form-errors'

export interface Crew {
    name: string
    rows: { title: string }[]
}

interface ErrorsProps {
    control: Control<Crew>
}

function Summary({ errors }: { errors: FieldErrors<Crew> }) {
    const texts = [errors.root?.message, errors.name?.message, errors.rows?.[0]?.title?.message]
    return <Text>{texts.filter(Boolean).join(', ')}</Text>
}

export function ErrorsOfLibrary({ control }: ErrorsProps) {
    const { errors } = useFormState({ control })
    return <Summary errors={errors} />
}

export function ErrorsOfHook({ control }: ErrorsProps) {
    return <Summary errors={useFormErrors({ control })} />
}

export function ErrorsOfRows({ control }: ErrorsProps) {
    return <Summary errors={useFormErrors({ control, name: 'rows' })} />
}
