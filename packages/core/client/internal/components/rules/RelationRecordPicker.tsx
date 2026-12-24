import { SelectButton } from '@tinycld/core/client/internal/components/rules/rule-parts'
import {
    choicesOf,
    hasRecordPicker,
    MAX_CHOICES,
    useRecordRows,
} from '@tinycld/core/client/internal/lib/automation/record-choices'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { invalidA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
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
    /** The id of the element with the error text. */
    errorId?: string
    /** Offers "None", which gives an empty text. */
    canBeEmpty?: boolean
}

/** Picks a record by its name. Of a collection that core cannot name records of, the user types the id. */
export function RelationRecordPicker(props: RelationRecordPickerProps) {
    if (!hasRecordPicker(props.target)) return <RecordIdInput {...props} />
    return <RecordMenu {...props} />
}

function RecordIdInput(props: RelationRecordPickerProps) {
    const { value, onChange, accessibilityLabel, isInvalid = false, errorId } = props
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    const border = isInvalid ? 'border-danger' : 'border-border'
    return (
        <PlainInput
            value={value}
            onChangeText={onChange}
            accessibilityLabel={accessibilityLabel}
            {...invalidA11y(isInvalid, errorId)}
            placeholder="Record id"
            placeholderTextColor={placeholderColor}
            autoCapitalize="none"
            autoCorrect={false}
            className={`min-w-0 flex-1 rounded-lg border bg-background px-2.5 py-1.5 text-sm text-foreground ${border} ${touchTarget}`}
        />
    )
}

function RecordMenu(props: RelationRecordPickerProps) {
    const { target, value, accessibilityLabel = 'Record', isInvalid, errorId } = props
    const records = useRecordRows(target)
    // Not limited to `match`: a record that no longer fits must still show its name
    const chosen = choicesOf(target, records.rows, {}).find(({ id }) => id === value)
    const text = value === '' ? 'Select…' : (chosen?.name ?? missingName(records))
    return (
        <Menu
            title={accessibilityLabel}
            placement="bottom-start"
            trigger={
                <SelectButton
                    purpose={accessibilityLabel}
                    text={text}
                    isInvalid={isInvalid}
                    errorId={errorId}
                    className="flex-1"
                />
            }
        >
            <Choices {...props} records={records} />
        </Menu>
    )
}

type Records = ReturnType<typeof useRecordRows>

function missingName({ isError, isReady }: Records): string {
    if (isError) return 'The name did not load'
    // The record can be gone, or one that this user may not read
    return isReady ? 'Unknown record' : '…'
}

interface ChoicesProps extends RelationRecordPickerProps {
    records: Records
}

/** Only in the open menu, so each open starts with an empty search. */
function Choices({ target, match, value, onChange, canBeEmpty = false, records }: ChoicesProps) {
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    const [term, setTerm] = useState('')
    const found = choicesOf(target, records.rows, { term, match })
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
            <NoneItem
                isVisible={canBeEmpty && term === ''}
                isSelected={value === ''}
                onSelect={() => onChange('')}
            />
            {items}
            <Hint text={hintOf(records, term, found.length)} />
            <TryAgain isVisible={records.isError} onPress={records.retry} />
        </>
    )
}

interface NoneItemProps {
    isVisible: boolean
    isSelected: boolean
    onSelect: () => void
}

function NoneItem({ isVisible, isSelected, onSelect }: NoneItemProps) {
    if (!isVisible) return null
    return <Menu.Item label="None" isSelected={isSelected} onSelect={onSelect} />
}

/** It keeps the menu open, for the rows that then come. */
function TryAgain({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <Menu.Custom className="px-3 pb-2">
            <Button
                variant="outline"
                size="sm"
                className={`self-start ${touchTarget}`}
                onPress={onPress}
            >
                <ButtonText>Try again</ButtonText>
            </Button>
        </Menu.Custom>
    )
}

function hintOf({ isReady, isCut, isError }: Records, term: string, count: number): string | null {
    if (isError) return 'The list did not load.'
    if (!isReady) return 'Loading…'
    if (count > MAX_CHOICES) return `Showing the first ${MAX_CHOICES} — keep typing to narrow`
    // The search looks only at the rows that this device has
    if (isCut) return `${count === 0 ? 'No matches' : 'The matches'} in the first 1,000 records`
    if (count > 0) return null
    return term.trim() === '' ? 'Nothing to choose from' : 'No matches'
}

function Hint({ text }: { text: string | null }) {
    if (text === null) return null
    return <Text className="px-3 py-2 text-xs text-muted-foreground">{text}</Text>
}
