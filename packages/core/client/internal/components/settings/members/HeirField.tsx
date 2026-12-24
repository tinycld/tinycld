import { Avatar } from '@tinycld/core/client/components/Avatar'
import { SearchField } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { type Person, usePersons } from '@tinycld/core/client/lib/use-persons'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type Ref, useRef, useState } from 'react'
import { Pressable, Text, type TextInputInstance, View, type ViewInstance } from 'react-native'

const nameOf = ({ name, email }: Person) => name || email || 'No name'

/** So few that the rest of the dialog stays on the screen. The search finds the others. */
const MOST_SHOWN = 5

function findPersons(persons: Person[], leaverId: string, query: string) {
    const text = query.trim().toLowerCase()
    return persons
        .filter(({ id, isGuest }) => !isGuest && id !== leaverId)
        .filter(({ name, email }) => `${name}\n${email ?? ''}`.toLowerCase().includes(text))
}

interface HeirFieldProps {
    leaverId: string
    /** The id of the chosen person, or an empty text. */
    value: string
    onChange: (personId: string) => void
    isDisabled: boolean
}

/** Chooses who gets the work of a person who leaves: anybody with an active account who is no guest. */
export function HeirField({ leaverId, value, onChange, isDisabled }: HeirFieldProps) {
    const { persons, isReady, isError, retry } = usePersons()
    const [query, setQuery] = useState('')
    const input = useRef<TextInputInstance>(null)
    const chosenRow = useRef<ViewInstance>(null)
    const chosen = persons.find(({ id }) => id === value)
    if (isError) return <PersonsFailure onRetry={retry} />
    if (!isReady) return null
    if (chosen) {
        const change = () => {
            onChange('')
            setQuery('')
            requestAnimationFrame(() => input.current?.focus())
        }
        return (
            <ChosenPerson
                ref={chosenRow}
                person={chosen}
                onChange={change}
                isDisabled={isDisabled}
            />
        )
    }
    const choose = (person: Person) => {
        onChange(person.id)
        // The pressed row is gone
        requestAnimationFrame(() => {
            if (chosenRow.current) moveFocus(chosenRow.current)
        })
    }
    const found = findPersons(persons, leaverId, query)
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

function PersonLine({ person }: { person: Person }) {
    return (
        <>
            <Avatar user={{ ...person, name: nameOf(person) }} size={28} />
            <View className="min-w-0 flex-1">
                <Text className="text-sm text-foreground" numberOfLines={1}>
                    {nameOf(person)}
                </Text>
                <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                    {person.email}
                </Text>
            </View>
        </>
    )
}

function PersonRow({ person, onPress }: { person: Person; onPress: () => void }) {
    return (
        <Pressable
            testID={`heir-${person.email ?? person.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Give the work to ${nameOf(person)}`}
            onPress={onPress}
            className="min-h-11 flex-row items-center gap-3 rounded-md px-2 py-1 hover:bg-foreground/5 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring"
        >
            <PersonLine person={person} />
        </Pressable>
    )
}

interface ChosenPersonProps {
    ref: Ref<ViewInstance>
    person: Person
    onChange: () => void
    isDisabled: boolean
}

function ChosenPerson({ ref, person, onChange, isDisabled }: ChosenPersonProps) {
    const touchTarget = useTouchTarget()
    return (
        <View
            ref={ref}
            tabIndex={-1}
            testID="heir-chosen"
            accessibilityLabel={`The new owner is ${nameOf(person)}`}
            className="flex-row items-center gap-3 rounded-lg border border-border px-3 py-2 web:outline-none"
        >
            <PersonLine person={person} />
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
