import { Avatar } from '@tinycld/core/client/components/Avatar'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import {
    type Group,
    type GroupMember,
    useGroupMembers,
    useGroupMutations,
} from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import { SearchField } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useMemberCount } from '@tinycld/core/client/internal/lib/groups/use-member-count'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { type Person, usePersons } from '@tinycld/core/client/lib/use-persons'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { X } from 'lucide-react-native'
import { type ReactNode, type Ref, useState } from 'react'
import { Text, type TextInputInstance, View, type ViewInstance } from 'react-native'

export const nameOfMember = ({ user }: GroupMember) => user?.name || user?.email || 'Unknown person'

/** A member to remove. */
export interface Removal {
    member: GroupMember
    /** The membership in the next row. */
    nextId: string | undefined
}

interface GroupMembersProps {
    group: Group
    /** The press on "Add" took the focus, and its row goes away. */
    onAdded: () => void
    onRemove: (removal: Removal) => void
    searchInput: Ref<TextInputInstance>
    /** The last removal that the user asked for. */
    removal: Removal | undefined
    /** Get the buttons of the two rows of `removal`, while these rows are there. */
    removeButton: Ref<ViewInstance>
    nextButton: Ref<ViewInstance>
}

/** The search that adds a person, and the members by name. It brings no scroll view. */
export function GroupMembers(props: GroupMembersProps) {
    const { group, onAdded, searchInput, ...list } = props
    const { members, isReady, isError } = useGroupMembers(group.id)
    const { addMember } = useGroupMutations()
    const [query, setQuery] = useState('')
    // On a phone, the keyboard would cover the members
    const isMobile = useBreakpoint() === 'mobile'
    const add = ({ id }: Person) => {
        addMember.mutate({ groupId: group.id, userId: id })
        setQuery('')
        onAdded()
    }
    // Without the members, the search would offer persons who are in the group
    if (isError) return <MembersFailure groupId={group.id} />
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
            <Candidates isVisible={isReady} query={query} members={members} onAdd={add} />
            <MemberList isVisible={isReady} members={members} {...list} />
        </View>
    )
}

// The server refuses to give more rows for one query
const MOST_MEMBERS = 10_000

function MembersFailure({ groupId }: { groupId: string }) {
    const count = useMemberCount(groupId)
    const isTooLarge = count !== undefined && count > MOST_MEMBERS
    if (!isTooLarge) return <Note text="The members did not load." />
    return (
        <Note text="This group has more than 10,000 members. That is too many to show or change them here." />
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
    isVisible: boolean
    query: string
    members: GroupMember[]
    onAdd: (person: Person) => void
}

function Candidates({ isVisible, query, members, onAdd }: CandidatesProps) {
    // Not from `users`: only this list leaves out who is disabled for each role that may read it
    const { persons, isReady, isError, retry } = usePersons()
    if (!isVisible || query.trim() === '') return null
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
    const touchTarget = useTouchTarget()
    return (
        <View className="flex-row items-center justify-between gap-3">
            <Note text="The persons did not load." />
            <Button size="sm" variant="outline" className={touchTarget} onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
    )
}

function AddButton({ name, onPress }: { name: string; onPress: () => void }) {
    const touchTarget = useTouchTarget()
    return (
        <ServerActionButton
            size="sm"
            variant="outline"
            className={touchTarget}
            accessibilityLabel={`Add ${name}`}
            onPress={onPress}
        >
            <ButtonText>Add</ButtonText>
        </ServerActionButton>
    )
}

type MemberListProps = { isVisible: boolean; members: GroupMember[] } & Pick<
    GroupMembersProps,
    'onRemove' | 'removal' | 'removeButton' | 'nextButton'
>

function MemberList(props: MemberListProps) {
    const { isVisible, members, onRemove, removal, removeButton, nextButton } = props
    if (!isVisible) return null
    if (members.length === 0) return <Note text="No members yet" />
    const sorted = members.toSorted((a, b) => nameOfMember(a).localeCompare(nameOfMember(b)))
    const refOf = (id: string) => {
        if (id === removal?.member.id) return removeButton
        return id === removal?.nextId ? nextButton : undefined
    }
    const rows = sorted.map((member, index) => (
        <PersonRow
            key={member.id}
            testID={`group-member-${member.user?.email}`}
            person={{ ...member.user, id: member.userId, name: nameOfMember(member) }}
            isDisabled={member.user?.disabled}
            isFirst={index === 0}
        >
            <RowAction
                ref={refOf(member.id)}
                label={`Remove ${nameOfMember(member)}`}
                icon={X}
                onPress={() => onRemove({ member, nextId: sorted[index + 1]?.id })}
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
