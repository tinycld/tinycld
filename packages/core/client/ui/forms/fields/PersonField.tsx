import { SelectButton } from '@tinycld/core/client/internal/components/rules/rule-parts'
import { useFieldNotes } from '@tinycld/core/client/internal/lib/forms/live-notes'
import {
    personIdsOf,
    usePersonNames,
} from '@tinycld/core/client/internal/lib/forms/use-person-names'
import { memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { groupA11y } from '@tinycld/core/client/lib/a11y-state'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { type Person, usePersons } from '@tinycld/core/client/lib/use-persons'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type Control, useController } from '@tinycld/core/client/ui/form'
import { FieldNote, type FieldNoteProps } from '@tinycld/core/client/ui/form/LiveNote'
import { useFieldFocus } from '@tinycld/core/client/ui/form/use-field-focus'
import { Menu } from '@tinycld/core/client/ui/menu'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { X } from 'lucide-react-native'
import { type Ref, useRef, useState } from 'react'
import { type HostInstance, Platform, Pressable, Text, View, type ViewInstance } from 'react-native'
import type { FieldKindProps } from '../field-kinds'

/** So few that the list stays short. The search finds the others. */
const MOST_SHOWN = 50

interface PersonInputProps {
    control: Control<FormValues>
    name: string
    multiple: boolean
    /** A value that is not required can be set back to none. */
    isRequired: boolean
    mode: FieldKindProps['mode']
    testID: string
    /** The name of the input for a screen reader. */
    label: string
    /** The ids of the error and the note that show now. */
    errorId?: string
    /** Gets the button that opens the list, such as for the focus of a table. */
    buttonRef?: (node: ViewInstance | null) => void
    onFocus?: () => void
    onBlur?: () => void
}

/**
 * The input of a person field and of a person cell. A page with no session cannot read a person: a form that a visitor
 * gets has no such field, and a package page that shows a record to a visitor gets this text in place of an id.
 */
export function PersonInput(props: PersonInputProps) {
    if (useDb() === null) {
        return (
            <Text testID={props.testID} className="py-2 text-muted-foreground">
                This field is not available here.
            </Text>
        )
    }
    return <LivePersonInput {...props} />
}

function LivePersonInput(props: PersonInputProps) {
    const { control, name, multiple, mode } = props
    const { field, fieldState } = useController({ control, name })
    const buttonRef = useFieldFocus<ViewInstance>(field, { callerRef: props.buttonRef })
    const ids = personIdsOf(field.value)
    const nameOf = usePersonNames(ids)
    const names = ids.map(nameOf).join(', ')
    if (mode === 'read') {
        return <PersonText text={names} {...props} />
    }
    const shared = {
        ...props,
        nameOf,
        buttonRef,
        isInvalid: fieldState.invalid,
        isDisabled: mode === 'design',
    }
    if (multiple) return <ManyPersons {...shared} ids={ids} onChange={field.onChange} />
    return <OnePerson {...shared} id={ids[0] ?? null} onChange={field.onChange} />
}

function PersonText({ text, testID, label }: { text: string; testID: string; label: string }) {
    const tone = text ? 'text-foreground' : 'text-muted-foreground'
    return (
        <Text testID={testID} accessibilityLabel={`${label}: ${text || 'Empty'}`} className={tone}>
            {text || 'Empty'}
        </Text>
    )
}

interface SharedProps extends Omit<PersonInputProps, 'buttonRef'> {
    nameOf: (id: string) => string
    buttonRef: Ref<ViewInstance>
    isInvalid: boolean
    isDisabled: boolean
}

function OnePerson(props: SharedProps & { id: string | null; onChange: (id: unknown) => void }) {
    const { id, nameOf, label, testID, isInvalid, errorId, isDisabled, isRequired } = props
    const [isOpen, setOpen] = useState(false)
    const trigger = (
        <SelectButton
            ref={props.buttonRef}
            purpose={label}
            text={id === null ? 'Choose…' : nameOf(id)}
            isInvalid={isInvalid}
            errorId={errorId}
            disabled={isDisabled}
            aria-disabled={isDisabled}
            onFocus={props.onFocus}
            onBlur={props.onBlur}
            className="min-w-0"
            testID={`${testID}-button`}
        />
    )
    return (
        <View testID={testID}>
            <Menu
                title={label}
                placement="bottom-start"
                trigger={trigger}
                isOpen={isOpen}
                onOpenChange={setOpen}
            >
                <PersonChoices
                    isOpen={isOpen}
                    testID={testID}
                    chosen={id}
                    hidden={[]}
                    canClear={!isRequired}
                    onChoose={props.onChange}
                />
            </Menu>
        </View>
    )
}

interface ManyProps extends SharedProps {
    ids: string[]
    onChange: (ids: string[]) => void
}

function ManyPersons(props: ManyProps) {
    const { ids, onChange, nameOf, label, testID, isInvalid, errorId, isDisabled } = props
    const [isOpen, setOpen] = useState(false)
    const touchTarget = useTouchTarget()
    const removeButtons = useRef(new Map<string, HostInstance>())
    const addButton = useRef<HostInstance | null>(null)
    // The pressed button goes away: the focus goes to the next person, else to the button that adds one
    const remove = (id: string) => {
        const next = ids[ids.indexOf(id) + 1]
        const target = (next && removeButtons.current.get(next)) || addButton.current
        if (target) moveFocus(target)
        onChange(ids.filter(other => other !== id))
    }
    const setAddButton = (node: ViewInstance | null) => {
        addButton.current = node
        if (typeof props.buttonRef === 'function') props.buttonRef(node)
    }
    const chips = ids.map(id => (
        <PersonChip
            key={id}
            name={nameOf(id)}
            isDisabled={isDisabled}
            onRemove={() => remove(id)}
            buttonRef={node => {
                if (node) removeButtons.current.set(id, node)
                else removeButtons.current.delete(id)
            }}
            testID={`${testID}-remove-${id}`}
        />
    ))
    const trigger = (
        <Button
            // The type of the library says that the ref gets the props, and it gets the view
            ref={setAddButton as unknown as Ref<never>}
            variant="outline"
            size="sm"
            className={`self-start ${touchTarget}`}
            isDisabled={isDisabled}
            accessibilityLabel={`Add person to ${label}`}
            testID={`${testID}-button`}
        >
            <ButtonText>Add person</ButtonText>
        </Button>
    )
    return (
        <View testID={testID} {...groupA11y(label, isInvalid, errorId)} className="gap-2">
            <ChipList isVisible={ids.length > 0}>{chips}</ChipList>
            <Menu
                title={label}
                placement="bottom-start"
                trigger={trigger}
                isOpen={isOpen}
                onOpenChange={setOpen}
            >
                <PersonChoices
                    isOpen={isOpen}
                    testID={testID}
                    chosen={null}
                    hidden={ids}
                    canClear={false}
                    onChoose={id => {
                        if (id !== null) onChange([...ids, id])
                    }}
                />
            </Menu>
        </View>
    )
}

function ChipList({ isVisible, children }: { isVisible: boolean; children: React.ReactNode }) {
    if (!isVisible) return null
    return <View className="flex-row flex-wrap gap-1.5">{children}</View>
}

interface PersonChipProps {
    name: string
    isDisabled: boolean
    onRemove: () => void
    buttonRef: (node: ViewInstance | null) => void
    testID: string
}

function PersonChip({ name, isDisabled, onRemove, buttonRef, testID }: PersonChipProps) {
    const color = useThemeColor('foreground')
    const touchTarget = useTouchTarget()
    return (
        <View className="max-w-full flex-row items-center gap-1 rounded-full border border-border bg-surface-secondary py-0.5 pl-2.5 pr-1">
            <Text className="min-w-0 shrink text-sm text-foreground" numberOfLines={1}>
                {name}
            </Text>
            <Pressable
                ref={buttonRef}
                onPress={onRemove}
                disabled={isDisabled}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${name}`}
                className={`items-center justify-center rounded-full p-1 web:focus-visible:ring-2 web:focus-visible:ring-ring ${touchTarget}`}
                testID={testID}
            >
                <X size={14} color={color} />
            </Pressable>
        </View>
    )
}

interface ChoicesProps {
    isOpen: boolean
    testID: string
    chosen: string | null
    /** The persons that are chosen already, which the list does not offer again. */
    hidden: readonly string[]
    canClear: boolean
    onChoose: (id: string | null) => void
}

const detailOf = ({ email, isGuest }: Person) =>
    [email, isGuest ? 'Guest' : null].filter(Boolean).join(' · ') || undefined

function findPersons(persons: readonly Person[], term: string, hidden: readonly string[]) {
    const words = term.toLowerCase().split(/\s+/).filter(Boolean)
    return persons
        .filter(({ id }) => !hidden.includes(id))
        .filter(({ name, email }) => {
            const text = `${name}\n${email ?? ''}`.toLowerCase()
            return words.every(word => text.includes(word))
        })
}

/** In the menu only, so each open starts with an empty search. The list is read only while the menu is open. */
function PersonChoices({ isOpen, testID, chosen, hidden, canClear, onChoose }: ChoicesProps) {
    const { persons, isReady, isError, retry } = usePersons({ isEnabled: isOpen })
    const [term, setTerm] = useState('')
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    // After a failure the list can be old
    const found = isError ? [] : findPersons(persons, term, hidden)
    const items = found
        .slice(0, MOST_SHOWN)
        .map(person => (
            <Menu.Item
                key={person.id}
                label={memberName(person)}
                description={detailOf(person)}
                isSelected={person.id === chosen}
                onSelect={() => onChoose(person.id)}
                testID={`${testID}-option-${person.id}`}
            />
        ))
    return (
        <>
            <Menu.Custom className="px-2 pt-1 pb-2">
                <PlainInput
                    value={term}
                    onChangeText={setTerm}
                    autoFocus={Platform.OS === 'web'}
                    accessibilityLabel="Search persons"
                    placeholder="Search by name or email"
                    placeholderTextColor={placeholderColor}
                    className={`rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground ${touchTarget}`}
                />
            </Menu.Custom>
            <NoneItem isVisible={canClear && term === ''} onSelect={() => onChoose(null)} />
            {items}
            <Hint text={hintOf(isError, isReady, found.length)} />
            <TryAgain isVisible={isError} onPress={retry} />
        </>
    )
}

function hintOf(isError: boolean, isReady: boolean, count: number): string | null {
    if (isError) return 'The persons did not load.'
    if (!isReady) return 'Loading the persons…'
    if (count === 0) return 'Nobody found'
    if (count <= MOST_SHOWN) return null
    return `${count - MOST_SHOWN} more. Type a part of the name to find a person.`
}

function Hint({ text }: { text: string | null }) {
    if (text === null) return null
    return <Text className="px-3 py-2 text-xs text-muted-foreground">{text}</Text>
}

function NoneItem({ isVisible, onSelect }: { isVisible: boolean; onSelect: () => void }) {
    if (!isVisible) return null
    return <Menu.Item label="None" onSelect={onSelect} />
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

export function PersonKind(props: FieldKindProps) {
    const { field, resolved, control, mode, testID, label, errorId, isRequired } = props
    const { custom, builtin } = resolved
    const multiple = (custom?.kind === 'user' ? custom.multiple : builtin?.multiple) ?? false
    return (
        <PersonInput
            control={control}
            name={field.key}
            multiple={multiple}
            isRequired={isRequired ?? field.required}
            mode={mode}
            testID={testID}
            label={label}
            errorId={errorId}
        />
    )
}

/** The note of a live edit of a person field or cell, with the names of the other value. */
export function PersonNote(props: FieldNoteProps<FormValues>) {
    if (useDb() === null) return null
    return <LivePersonNote {...props} />
}

function LivePersonNote(props: FieldNoteProps<FormValues>) {
    const notes = useFieldNotes(props.control, props.name)
    const options = usePersonOptions(personIdsOf(notes?.theirs?.value))
    return <FieldNote {...props} kind="user" options={options} />
}

/** The ids with their names, in the form of the options of a choice list. */
export function usePersonOptions(ids: readonly string[]) {
    const nameOf = usePersonNames(ids)
    return ids.map(id => ({ value: id, label: nameOf(id) }))
}
