import { RecordRows } from '@tinycld/core/client/internal/components/rules/RecordRows'
import { SelectButton } from '@tinycld/core/client/internal/components/rules/rule-parts'
import {
    choicesOf,
    detailOf,
    MAX_CHOICES,
} from '@tinycld/core/client/internal/lib/automation/record-choices'
import { useRecordPicker } from '@tinycld/core/client/internal/lib/automation/use-record-picker'
import { useRecordSearch } from '@tinycld/core/client/internal/lib/automation/use-record-search'
import {
    useChosenRecord,
    useHasNamesake,
    useRecordRows,
    useRecordsById,
} from '@tinycld/core/client/internal/lib/automation/use-records'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { invalidA11y } from '@tinycld/core/client/lib/a11y-state'
import type {
    PickerRecord,
    PickerUse,
    RecordPicker,
} from '@tinycld/core/client/lib/automation/record-pickers'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Menu } from '@tinycld/core/client/ui/menu'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import type { RelationMatch } from '@tinycld/core/shared/lib/automation/types'
import { Text, View } from 'react-native'

export interface RelationRecordPickerProps {
    /** The address of the collection. */
    target: string
    use: PickerUse
    /** The id of the record, or an empty text. */
    value: string
    onChange: (id: string) => void
    accessibilityLabel?: string
    /** Only records whose fields equal these values. */
    match?: RelationMatch
    isInvalid?: boolean
    /** The id of the element with the error text. */
    errorId?: string
    /** Offers "None", which gives an empty text. */
    canBeEmpty?: boolean
}

/** Picks a record by its name. Of a collection that no picker names, the user types the id. */
export function RelationRecordPicker(props: RelationRecordPickerProps) {
    const found = useRecordPicker(props.target)
    if (found.state === 'ready') return <RecordMenu {...props} picker={found.picker} />
    if (found.state === 'none') return <RecordIdInput {...props} />
    const retry = found.state === 'error' ? found.retry : undefined
    return <NoList {...props} state={found.state} retry={retry} />
}

const NO_NAME = { loading: '…', unavailable: 'Unknown record', error: 'The name did not load' }

interface NoListProps extends RelationRecordPickerProps {
    state: keyof typeof NO_NAME
    retry: (() => void) | undefined
}

/** In place of the menu while there is no picker: the id is never shown. */
function NoList(props: NoListProps) {
    const { value, state, retry, accessibilityLabel = 'Record', isInvalid, errorId } = props
    return (
        <View className="flex-1 flex-row items-center gap-2">
            <SelectButton
                purpose={accessibilityLabel}
                text={value === '' ? 'Select…' : NO_NAME[state]}
                isInvalid={isInvalid}
                errorId={errorId}
                disabled
                className="flex-1"
            />
            <Retry onPress={retry} />
        </View>
    )
}

function Retry({ onPress }: { onPress: (() => void) | undefined }) {
    if (onPress === undefined) return null
    return (
        <Button variant="outline" size="sm" onPress={onPress}>
            <ButtonText>Try again</ButtonText>
        </Button>
    )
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

type MenuProps = RelationRecordPickerProps & { picker: RecordPicker }

function RecordMenu(props: MenuProps) {
    const { target, value, picker, accessibilityLabel = 'Record', isInvalid, errorId } = props
    const chosen = useChosenRecord(target, value)
    const detail = useChosenDetail(target, picker, chosen.record)
    const name = nameOfChosen(picker, chosen)
    return (
        <Menu
            title={accessibilityLabel}
            placement="bottom-start"
            trigger={
                <SelectButton
                    purpose={accessibilityLabel}
                    text={value === '' ? 'Select…' : [name, detail].filter(Boolean).join(' · ')}
                    isInvalid={isInvalid}
                    errorId={errorId}
                    className="flex-1"
                />
            }
        >
            <Choices {...props} />
        </Menu>
    )
}

/** The second line of the chosen record, only when another one has the same name. */
function useChosenDetail(target: string, picker: RecordPicker, record: PickerRecord | undefined) {
    const { detail, within = '', search, orderBy } = picker
    const hasNamesake = useHasNamesake(target, search ?? orderBy, detail ? record : undefined)
    const parentId = String(record?.[within] ?? '')
    const parents = useRecordsById(target, hasNamesake && parentId ? [parentId] : [])
    if (!hasNamesake || record === undefined) return ''
    return detailOf(picker, record, parents.byId, parents.isReady)
}

function nameOfChosen(
    picker: RecordPicker,
    { record, isReady, isError }: ReturnType<typeof useChosenRecord>
): string {
    if (record) return picker.name(record) || 'No name'
    if (isError) return 'The name did not load'
    // The record can be gone, or one that this user may not read
    return isReady ? 'Unknown record' : '…'
}

/** Only in the open menu, so each open starts with an empty search. */
function Choices({ target, picker, match, value, onChange, use, canBeEmpty = false }: MenuProps) {
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    const search = useRecordSearch(target, picker, match)
    const local = useRecordRows(target, picker.orderBy, match)
    const { term } = search
    const records = search.isActive
        ? { ...search, isCut: false, isMore: search.rows.length > MAX_CHOICES }
        : { ...local, isTooWide: false, isMore: false }
    // The server did the search: the name of a record can be another text than the searched field
    const found = choicesOf(picker, records.rows, search.isActive ? '' : term)
    const shown = found.slice(0, MAX_CHOICES)
    const { within = '' } = picker
    const parents = useRecordsById(
        target,
        shown.map(({ record }) => String(record[within] ?? '')).filter(Boolean)
    )
    const rows = shown.map(({ id, name, record }) => ({
        id,
        name,
        detail: detailOf(picker, record, parents.byId, parents.isReady),
    }))
    const hint = hintOf(records, term, found.length, search.isActive)
    return (
        <>
            <Menu.Custom className="px-2 pt-1 pb-2">
                <PlainInput
                    value={term}
                    onChangeText={search.type}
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
            <RecordRows
                rows={rows}
                value={value}
                onChange={onChange}
                use={use}
                useReasons={picker.useReasons}
            />
            <Hint text={hint} />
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
    if (!isVisible) return null
    return (
        <Menu.Custom className="px-3 pb-2">
            <Button variant="outline" size="sm" className="self-start" onPress={onPress}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </Menu.Custom>
    )
}

interface Listed {
    isReady: boolean
    isError: boolean
    /** The rows of the device are the first 1,000 only. */
    isCut: boolean
    /** The server found more than the menu shows. */
    isMore: boolean
    isTooWide: boolean
}

function hintOf(records: Listed, term: string, count: number, isOnServer: boolean): string | null {
    const { isReady, isCut, isError, isMore, isTooWide } = records
    if (isError) return 'The list did not load.'
    if (isTooWide) return 'Type more to get fewer'
    if (!isReady) return 'Loading…'
    if (isMore || count > MAX_CHOICES) return 'Type more to get fewer'
    // The search looks only at the rows that this device has
    if (isCut) return `${count === 0 ? 'No matches' : 'The matches'} in the first 1,000 records`
    if (count > 0) return null
    if (isOnServer) return 'No name has a word that starts with this text'
    return term.trim() === '' ? 'Nothing to choose from' : 'No matches'
}

function Hint({ text }: { text: string | null }) {
    if (text === null) return null
    return <Text className="px-3 py-2 text-xs text-muted-foreground">{text}</Text>
}
