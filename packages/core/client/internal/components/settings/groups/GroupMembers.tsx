import { Avatar } from '@tinycld/core/client/components/Avatar'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import {
    type Group,
    type GroupMember,
    useGroupMutations,
} from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import {
    RowAction,
    SearchField,
} from '@tinycld/core/client/internal/components/settings/list-parts'
import { type Person, usePersons } from '@tinycld/core/client/lib/use-persons'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { X } from 'lucide-react-native'
import { type ReactNode, type Ref, type RefObject, useState } from 'react'
import { Text, type TextInputInstance, View, type ViewInstance } from 'react-native'

export const nameOfMember = ({ user }: GroupMember) => user?.name || user?.email || 'Unknown person'

interface GroupMembersProps {
    group: Group
    onRemove: (member: GroupMember) => void
    searchInput: RefObject<TextInputInstance | null>
    /** Gets the remove button of the member `removedId`, while that row is there. */
    removeButton: Ref<ViewInstance>
    removedId: string | undefined
}

/** The search that adds a person, and the members by name. It brings no scroll view. */
export function GroupMembers(props: GroupMembersProps) {
    const { group, searchInput, ...list } = props
    const { addMember } = useGroupMutations()
    const [query, setQuery] = useState('')
    // On a phone, the keyboard would cover the members
    const isMobile = useBreakpoint() === 'mobile'
    const add = ({ id }: Person) => {
        addMember.mutate({ groupId: group.id, userId: id })
        setQuery('')
        // The press took the focus, and the row goes away
        searchInput.current?.focus()
    }
    return (
        <View className="gap-3">
            <SearchField
                inputRef={searchInput}
                label="Add a person"
                placeholder="Add by name or email"
                value={query}
                onChange={setQuery}
                autoFocus={!isMobile}
            />
            <Candidates query={query} members={group.members} onAdd={add} />
            <MemberList members={group.members} {...list} />
        </View>
    )
}

const MOST_CANDIDATES = 20

/** The persons with `query` in the name or the email. A guest gets nothing from a group, and a member is in it already. */
function candidatesOf(persons: Person[], members: GroupMember[], query: string) {
    const memberIds = new Set(members.map(({ userId }) => userId))
    const text = query.trim().toLowerCase()
    return persons
        .filter(({ id, isGuest }) => !isGuest && !memberIds.has(id))
        .filter(({ name, email }) => `${name}\n${email ?? ''}`.toLowerCase().includes(text))
        .slice(0, MOST_CANDIDATES)
}

interface CandidatesProps {
    query: string
    members: GroupMember[]
    onAdd: (person: Person) => void
}

function Candidates({ query, members, onAdd }: CandidatesProps) {
    // Not from `users`: only this list leaves out who is disabled for each role that may read it
    const { persons, isReady, isError, retry } = usePersons()
    if (query.trim() === '') return null
    if (isError) return <LoadFailure onRetry={retry} />
    if (!isReady) return null
    const candidates = candidatesOf(persons, members, query)
    if (candidates.length === 0) return <Note text="No person found" />
    const rows = candidates.map((person, index) => (
        <PersonRow
            key={person.id}
            testID={`group-candidate-${person.email}`}
            person={person}
            isFirst={index === 0}
        >
            <AddButton name={person.name || person.email || ''} onPress={() => onAdd(person)} />
        </PersonRow>
    ))
    return <Rows>{rows}</Rows>
}

function LoadFailure({ onRetry }: { onRetry: () => void }) {
    return (
        <View className="flex-row items-center justify-between gap-3">
            <Note text="The persons did not load." />
            <Button size="sm" variant="outline" onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
    )
}

function AddButton({ name, onPress }: { name: string; onPress: () => void }) {
    const size = useBreakpoint() === 'mobile' ? 'min-h-11 min-w-11' : ''
    return (
        <ServerActionButton
            size="sm"
            variant="outline"
            className={size}
            accessibilityLabel={`Add ${name}`}
            onPress={onPress}
        >
            <ButtonText>Add</ButtonText>
        </ServerActionButton>
    )
}

type MemberListProps = { members: GroupMember[] } & Pick<
    GroupMembersProps,
    'onRemove' | 'removeButton' | 'removedId'
>

function MemberList({ members, onRemove, removeButton, removedId }: MemberListProps) {
    if (members.length === 0) return <Note text="No members yet" />
    const sorted = members.toSorted((a, b) => nameOfMember(a).localeCompare(nameOfMember(b)))
    const rows = sorted.map((member, index) => (
        <PersonRow
            key={member.id}
            testID={`group-member-${member.user?.email}`}
            person={{ ...member.user, id: member.userId, name: nameOfMember(member) }}
            isDisabled={member.user?.disabled}
            isFirst={index === 0}
        >
            <RowAction
                ref={member.id === removedId ? removeButton : undefined}
                label={`Remove ${nameOfMember(member)}`}
                icon={X}
                onPress={() => onRemove(member)}
            />
        </PersonRow>
    ))
    return <Rows>{rows}</Rows>
}

const Rows = ({ children }: { children: ReactNode }) => (
    <View className="overflow-hidden rounded-xl border border-border bg-surface">{children}</View>
)

const Note = ({ text }: { text: string }) => (
    <Text className="py-2 text-sm text-muted-foreground">{text}</Text>
)

interface PersonRowProps {
    testID: string
    person: { id: string; name: string; email?: string | null }
    isDisabled?: boolean
    isFirst: boolean
    /** The button at the end. */
    children: ReactNode
}

function PersonRow({ testID, person, isDisabled = false, isFirst, children }: PersonRowProps) {
    return (
        <View
            testID={testID}
            className={`min-h-14 flex-row items-center gap-3 py-1.5 pl-3 pr-2 ${isFirst ? '' : 'border-t border-border'}`}
        >
            <Avatar user={person} size={28} dimmed={isDisabled} />
            <View className="min-w-0 flex-1">
                <Text className="text-base text-foreground" numberOfLines={1}>
                    {person.name}
                </Text>
                <Text className="text-sm text-muted-foreground" numberOfLines={1}>
                    {person.email}
                </Text>
            </View>
            <DisabledMark isVisible={isDisabled} />
            {children}
        </View>
    )
}

function DisabledMark({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-sm text-muted-foreground">Disabled</Text>
}
