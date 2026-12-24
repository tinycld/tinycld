import { SelectButton } from '@tinycld/core/client/internal/components/rules/rule-parts'
import {
    choicesOf,
    hasRecordPicker,
    MAX_CHOICES,
    useRecordRows,
} from '@tinycld/core/client/internal/lib/automation/record-choices'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Menu } from '@tinycld/core/client/ui/menu'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import { useState } from 'react'
import { Text } from 'react-native'

export interface RelationRecordPickerProps {
    /** The address of the collection. */
    target: string
    /** The id of the record, or an empty text. */
    value: string
    onChange: (id: string) => void
    accessibilityLabel?: string
    /** Only records whose fields equal these values. */
    match?: Record<string, string | number | boolean>
    isInvalid?: boolean
}

/** Picks a record by its name. Of a collection that core cannot name records of, the user types the id. */
export function RelationRecordPicker(props: RelationRecordPickerProps) {
    if (!hasRecordPicker(props.target)) return <RecordIdInput {...props} />
    return <RecordMenu {...props} />
}

function RecordIdInput(props: RelationRecordPickerProps) {
    const { value, onChange, accessibilityLabel, isInvalid = false } = props
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    const border = isInvalid ? 'border-danger' : 'border-border'
    return (
        <PlainInput
            value={value}
            onChangeText={onChange}
            accessibilityLabel={accessibilityLabel}
            placeholder="Record id"
            placeholderTextColor={placeholderColor}
            autoCapitalize="none"
            autoCorrect={false}
            className={`min-w-0 flex-1 rounded-lg border bg-background px-2.5 py-1.5 text-sm text-foreground ${border} ${touchTarget}`}
        />
    )
}

function RecordMenu(props: RelationRecordPickerProps) {
    const { target, value, onChange, accessibilityLabel = 'Record', match, isInvalid } = props
    const { rows, isReady, isCut, isError } = useRecordRows(target)
    // Not limited to `match`: a record that no longer fits must still show its name
    const chosen = choicesOf(target, rows, {}).find(({ id }) => id === value)
    // The record can be gone, or one that this user may not read
    const missing = isReady ? 'Unknown record' : '…'
    const text = value === '' ? 'Select…' : (chosen?.name ?? missing)
    return (
        <Menu
            title={accessibilityLabel}
            placement="bottom-start"
            trigger={
                <SelectButton
                    purpose={accessibilityLabel}
                    text={text}
                    isInvalid={isInvalid}
                    className="flex-1"
                />
            }
        >
            <Choices
                target={target}
                rows={rows}
                match={match}
                value={value}
                onChange={onChange}
                isReady={isReady}
                isCut={isCut}
                isError={isError}
            />
        </Menu>
    )
}

type Rows = ReturnType<typeof useRecordRows>

interface ChoicesProps extends Rows, Omit<RelationRecordPickerProps, 'accessibilityLabel'> {}

/** Only in the open menu, so each open starts with an empty search. */
function Choices(props: ChoicesProps) {
    const { target, rows, match, value, onChange, isReady, isCut, isError } = props
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    const [term, setTerm] = useState('')
    const found = choicesOf(target, rows, { term, match })
    const items = found
        .slice(0, MAX_CHOICES)
        .map(({ id, name }) => (
            <Menu.Item
                key={id}
                label={name}
                isSelected={id === value}
                onSelect={() => onChange(id)}
                testID={`record-option-${id}`}
            />
        ))
    return (
        <>
            <Menu.Custom className="px-2 pt-1 pb-2">
                <PlainInput
                    value={term}
                    onChangeText={setTerm}
                    accessibilityLabel="Search"
                    placeholder="Search…"
                    placeholderTextColor={placeholderColor}
                    className={`rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground ${touchTarget}`}
                />
            </Menu.Custom>
            {items}
            <Hint text={hintOf({ isReady, isCut, isError, term, count: found.length })} />
        </>
    )
}

interface HintInput extends Pick<Rows, 'isReady' | 'isCut' | 'isError'> {
    term: string
    count: number
}

function hintOf({ isReady, isCut, isError, term, count }: HintInput): string | null {
    if (isError) return 'The list did not load.'
    if (!isReady) return 'Loading…'
    if (count > MAX_CHOICES) return `Showing the first ${MAX_CHOICES} — keep typing to narrow`
    if (count > 0) return null
    // The search looks only at the rows that this device has
    if (isCut) return 'No matches in the first 1,000 records'
    return term.trim() === '' ? 'Nothing to choose from' : 'No matches'
}

function Hint({ text }: { text: string | null }) {
    if (text === null) return null
    return <Text className="px-3 py-2 text-xs text-muted-foreground">{text}</Text>
}
