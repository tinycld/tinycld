import { Avatar } from '@tinycld/core/client/components/Avatar'
import { SearchField } from '@tinycld/core/client/internal/components/settings/list-parts'
import { afterKeyboard } from '@tinycld/core/client/internal/lib/after-keyboard'
import { useBoxFocus } from '@tinycld/core/client/internal/lib/use-box-focus'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { type Person, usePersons } from '@tinycld/core/client/lib/use-persons'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ROLE_LABELS } from '@tinycld/core/shared/lib/roles'
import { type Ref, useEffect, useRef, useState } from 'react'
import {
    type HostInstance,
    Platform,
    Pressable,
    Text,
    type TextInputInstance,
    type TextInstance,
    View,
} from 'react-native'

const nameOf = ({ name, email }: Person) => name || email || 'No name'

/** For a screen reader, which reads the label of a row and not the mark in it. */
const spokenNameOf = (person: Person) => `${nameOf(person)}${person.isGuest ? ', a guest' : ''}`

/** So few that the rest of the dialog stays on the screen. The search finds the others. */
const MOST_SHOWN = 5

/**
 * Moves the focus to the row of the chosen person: the search field had it, and goes with the choice. The move starts in
 * the commit that shows the row, and on web it also ends there. The choice sends a request, and its answer can open the
 * question for a proof: with a later move, the row would take the focus from that question.
 */
function useFocusAfterChoice(
    chosen: Person | undefined,
    focus: ReturnType<typeof useBoxFocus>['focus']
) {
    const isOwed = useRef(false)
    const cancel = useRef(() => {})
    useEffect(() => {
        if (chosen === undefined || !isOwed.current) return
        isOwed.current = false
        cancel.current = afterKeyboard(focus)
    })
    useEffect(() => () => cancel.current(), [])
    const cancelMove = () => cancel.current()
    const oweFocus = () => {
        cancelMove()
        isOwed.current = true
    }
    return { oweFocus, cancelMove }
}

/**
 * After "Change", the search field has the focus: it is new, so `autoFocus` gives it. On native that does not take the
 * cursor of the screen reader with it.
 */
function useSearchAfterChange(isChanged: boolean) {
    const input = useRef<TextInputInstance>(null)
    useEffect(() => {
        if (Platform.OS === 'web' || !isChanged || !input.current) return
        moveFocus(input.current as unknown as HostInstance)
    }, [isChanged])
    return input
}

function findPersons(persons: Person[], query: string) {
    const text = query.trim().toLowerCase()
    return persons.filter(({ name, email }) =>
        `${name}\n${email ?? ''}`.toLowerCase().includes(text)
    )
}

/**
 * Who can get the work of a person who leaves: each other person with an active account. The server refuses the others.
 * The list follows the changes of the users, so a chosen person can go out of it, or become a guest.
 *
 * `isNeeded` is false until the manager gives the work away: the list has all persons of the organization.
 */
export function useHeirs(leaverId: string, isNeeded: boolean) {
    const { persons, isReady, isError, retry } = usePersons({ isEnabled: isNeeded })
    // After a failure the list can be old
    const heirs = isError ? [] : persons.filter(({ id }) => id !== leaverId)
    return { heirs, isReady, isError, retry }
}

interface HeirFieldProps {
    list: ReturnType<typeof useHeirs>
    chosen: Person | undefined
    /** It gets the id of a person, or an empty text. */
    onChange: (personId: string) => void
    isDisabled: boolean
}

/** Chooses who gets the work of a person who leaves. */
export function HeirField({ list, chosen, onChange, isDisabled }: HeirFieldProps) {
    const { heirs, isReady, isError, retry } = list
    const [query, setQuery] = useState('')
    const [isChanged, setChanged] = useState(false)
    const input = useSearchAfterChange(isChanged)
    const chosenName = chosen ? `The new owner is ${spokenNameOf(chosen)}` : ''
    const chosenRow = useBoxFocus(chosenName)
    const { oweFocus, cancelMove } = useFocusAfterChoice(chosen, chosenRow.focus)
    if (isError) return <PersonsFailure onRetry={retry} />
    if (!isReady) {
        return <Text className="text-sm text-muted-foreground">Loading the persons…</Text>
    }
    if (chosen) {
        const change = () => {
            // A move to the row of the choice that waits for the keyboard
            cancelMove()
            setChanged(true)
            onChange('')
            setQuery('')
        }
        return (
            <ChosenPerson
                boxProps={chosenRow.boxProps}
                nameRef={chosenRow.textRef}
                person={chosen}
                onChange={change}
                isDisabled={isDisabled}
            />
        )
    }
    const choose = (person: Person) => {
        // The pressed row goes away
        oweFocus()
        setChanged(false)
        onChange(person.id)
    }
    const found = findPersons(heirs, query)
    const rows = found
        .slice(0, MOST_SHOWN)
        .map(person => <PersonRow key={person.id} person={person} onPress={() => choose(person)} />)
    return (
        <View className="gap-2">
            <SearchField
                inputRef={input}
                label="Find the new owner"
                placeholder="Search by name or email"
                value={query}
                onChange={setQuery}
                autoFocus={isChanged}
            />
            <View>{rows}</View>
            <ListNote count={found.length} />
        </View>
    )
}

function ListNote({ count }: { count: number }) {
    if (count > 0 && count <= MOST_SHOWN) return null
    const text =
        count === 0
            ? 'No person found'
            : `${count - MOST_SHOWN} more. Type a part of the name to find a person.`
    return <Text className="text-sm text-muted-foreground">{text}</Text>
}

function PersonsFailure({ onRetry }: { onRetry: () => void }) {
    const touchTarget = useTouchTarget()
    return (
        <View className="flex-row items-center gap-3">
            <Text accessibilityRole="alert" className="min-w-0 flex-1 text-sm text-foreground">
                The persons did not load.
            </Text>
            <Button size="sm" variant="outline" className={touchTarget} onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
    )
}

interface PersonLineProps {
    person: Person
    nameRef?: Ref<TextInstance>
}

function PersonLine({ person, nameRef }: PersonLineProps) {
    return (
        <>
            {/* The name is beside it, and a screen reader must say it one time */}
            <View aria-hidden>
                <Avatar user={{ ...person, name: nameOf(person) }} size={28} />
            </View>
            <View className="min-w-0 flex-1">
                <Text ref={nameRef} className="text-sm text-foreground" numberOfLines={1}>
                    {nameOf(person)}
                </Text>
                <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                    {person.email}
                </Text>
            </View>
            <GuestBadge isVisible={person.isGuest} />
        </>
    )
}

function GuestBadge({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View className="rounded-full bg-warning-soft px-2 py-0.5">
            <Text className="text-xs font-medium text-foreground">{ROLE_LABELS.guest}</Text>
        </View>
    )
}

function PersonRow({ person, onPress }: { person: Person; onPress: () => void }) {
    return (
        <Pressable
            testID={`heir-${person.email ?? person.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Give the work to ${spokenNameOf(person)}`}
            onPress={onPress}
            className="min-h-11 flex-row items-center gap-3 rounded-md px-2 py-1 hover:bg-foreground/5 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring"
        >
            <PersonLine person={person} />
        </Pressable>
    )
}

interface ChosenPersonProps extends PersonLineProps {
    boxProps: ReturnType<typeof useBoxFocus>['boxProps']
    onChange: () => void
    isDisabled: boolean
}

function ChosenPerson({ boxProps, nameRef, person, onChange, isDisabled }: ChosenPersonProps) {
    const touchTarget = useTouchTarget()
    return (
        <View
            {...boxProps}
            testID="heir-chosen"
            role="group"
            className="flex-row items-center gap-3 rounded-lg border border-border px-3 py-2 web:outline-none"
        >
            <PersonLine person={person} nameRef={nameRef} />
            <Button
                size="sm"
                variant="outline"
                className={touchTarget}
                accessibilityLabel="Choose another person"
                isDisabled={isDisabled}
                onPress={onChange}
            >
                <ButtonText>Change</ButtonText>
            </Button>
        </View>
    )
}
