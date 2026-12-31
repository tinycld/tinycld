import type { OperatorSetting } from '@ferrobase/client/operator'
import { scheduleOf } from '@tinycld/core/client/internal/lib/operator/backup-schedule'
import {
    type FormValues,
    type ServerField,
    storedValueOf,
} from '@tinycld/core/client/internal/lib/operator/server-form'
import { type Control, SelectInput, TextInput, useWatch } from '@tinycld/core/client/ui/form'
import { Text } from 'react-native'

const OFTEN = [
    { value: 'never', label: 'Never' },
    { value: 'day', label: 'Each day' },
    { value: 'week', label: 'Each week' },
]

const OTHER = { value: 'other', label: 'Another schedule' }

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map(
    (label, day) => ({ value: String(day), label })
)

interface ScheduleInputsProps {
    field: Extract<ServerField, { kind: 'schedule' }>
    entry: OperatorSetting
    control: Control<FormValues>
    /** The test ID of the field; the time and the day have their own name in its place. */
    testID: string
    onSubmit: () => void
}

export function ScheduleInputs({ field, entry, control, testID, onSubmit }: ScheduleInputsProps) {
    const frequency = useWatch({ control, name: field.name })
    const stored = storedValueOf(entry)
    const isOther = scheduleOf(stored).frequency === 'other'
    const idOf = (name: string) => testID.replace(field.name, name)
    return (
        <>
            <SelectInput
                control={control}
                name={field.name}
                label={field.label}
                options={isOther ? [...OFTEN, OTHER] : OFTEN}
                testID={testID}
            />
            <OtherText isVisible={frequency === 'other'} cron={String(stored)} />
            <Day
                isVisible={frequency === 'week'}
                {...{ field, control }}
                testID={idOf(field.dayName)}
            />
            <Time
                isVisible={frequency === 'day' || frequency === 'week'}
                {...{ field, control, onSubmit }}
                testID={idOf(field.timeName)}
            />
        </>
    )
}

function OtherText({ isVisible, cron }: { isVisible: boolean; cron: string }) {
    if (!isVisible) return null
    return (
        <Text testID="backup-schedule-other" className="mb-4 text-sm text-muted-foreground">
            The hours are {cron}. They stay until you choose others.
        </Text>
    )
}

type PartProps = Pick<ScheduleInputsProps, 'field' | 'control' | 'testID'> & { isVisible: boolean }

function Day({ isVisible, field, control, testID }: PartProps) {
    if (!isVisible) return null
    return (
        <SelectInput
            control={control}
            name={field.dayName}
            label="Day (UTC)"
            options={DAYS}
            testID={testID}
        />
    )
}

function Time({
    isVisible,
    field,
    control,
    testID,
    onSubmit,
}: PartProps & { onSubmit: () => void }) {
    if (!isVisible) return null
    return (
        <TextInput
            control={control}
            name={field.timeName}
            label="Time (UTC)"
            placeholder="03:00"
            testID={testID}
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={onSubmit}
        />
    )
}
