// For `input-notes.test.ts`. The name of the file makes Vitest run the React Compiler on it, as the build of the app does
// on each file.
import type { Control } from 'react-hook-form'
import { ButtonGroup } from './ButtonGroup'
import { FieldNote } from './LiveNote'
import { MultiSelectInput } from './MultiSelectInput'
import { NumberInput } from './NumberInput'
import { RadioInput } from './RadioInput'
import { SelectInput } from './SelectInput'
import { TextAreaInput } from './TextAreaInput'
import { TextInput } from './TextInput'
import { Toggle } from './Toggle'
import { NoteInCell } from './use-input-note'

export interface Settings {
    title: string
    secret: string
    about: string
    days: number
    isOpen: boolean
    plan: string
    mode: string | undefined
    size: string
    days_off: string[]
    color: string
}

const OPTIONS = [
    { value: 'one', label: 'First' },
    { value: 'two', label: 'Second' },
]
const MODES = [{ value: 'none', label: 'No mode' }, ...OPTIONS]

export function SettingsInputs({ control }: { control: Control<Settings> }) {
    return (
        <>
            <TextInput control={control} name="title" label="Title" />
            <TextInput
                control={control}
                name="secret"
                label="Secret"
                secureTextEntry
                textContentType="none"
            />
            <TextAreaInput control={control} name="about" label="About" />
            <NumberInput control={control} name="days" label="Days" />
            <Toggle control={control} name="isOpen" label="Open" />
            <SelectInput control={control} name="plan" label="Plan" options={OPTIONS} />
            <RadioInput
                control={control}
                name="mode"
                label="Mode"
                options={MODES}
                clearValue="none"
            />
            <ButtonGroup control={control} name="size" label="Size" options={OPTIONS} />
            <MultiSelectInput control={control} name="days_off" label="Off" options={OPTIONS} />
            <FieldNote control={control} name="color" id="color-note" />
        </>
    )
}

/** An input whose caller draws the error and the note. */
export function OwnNote({ control }: { control: Control<Settings> }) {
    return <TextInput control={control} name="title" label="Title" hideError noteId="mine" />
}

/** An input that a component of a host draws in a cell of the form. */
export function NoteOfCell({ control }: { control: Control<Settings> }) {
    return (
        <NoteInCell value={true}>
            <TextInput control={control} name="title" label="Title" />
        </NoteInCell>
    )
}
