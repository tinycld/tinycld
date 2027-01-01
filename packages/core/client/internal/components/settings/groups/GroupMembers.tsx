import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { Avatar } from '@tinycld/core/client/components/Avatar'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import {
    type Group,
    type GroupMember,
    useGroupMembers,
    useGroupMutations,
} from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    DisabledMark,
    SearchField,
} from '@tinycld/core/client/internal/components/settings/list-parts'
import { useMemberCount } from '@tinycld/core/client/internal/lib/groups/use-member-count'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { type Person, usePersons } from '@tinycld/core/client/lib/use-persons'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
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
    /** Get the buttons of the two rows of `removal`, while these rows are in the page. */
    removeButton: Ref<ViewInstance>
    nextButton: Ref<ViewInstance>
    list: Ref<FlashListRef<GroupMember>>
    /** What is above the search, and below the members. Each scrolls with them. */
    above: ReactNode
    below: ReactNode
}

const NO_MEMBERS: GroupMember[] = []

/**
 * The search that adds a person, and the members by name, in a list of its own. Only the rows on the screen are in the
 * page: a group can have 10,000 members.
 */
export function GroupMembers(props: GroupMembersProps) {
    const { group, onRemove, removal, removeButton, nextButton, list, above, below } = props
    const { members, isReady, isError, retry } = useGroupMembers(group.id)
    const sorted =
        isReady && !isError
            ? members.toSorted((a, b) => nameOfMember(a).localeCompare(nameOfMember(b)))
            : NO_MEMBERS
    const last = sorted.length - 1
    const refOf = (id: string) => {
        if (id === removal?.member.id) return removeButton
        return id === removal?.nextId ? nextButton : undefined
    }
    const header = (
        <>
            {above}
            <AddMember
                {...props}
                members={members}
                isReady={isReady}
                isError={isError}
                onRetry={retry}
            />
        </>
    )
    return (
        <FlashList<GroupMember>
            ref={list}
            data={sorted}
            extraData={removal}
            keyExtractor={({ id }) => id}
            renderItem={({ item, index }) => (
                <MemberRow
                    // Else the list gives the row to another member, and a button that has the focus changes its label
                    key={item.id}
                    ref={refOf(item.id)}
                    member={item}
                    isFirst={index === 0}
                    isLast={index === last}
                    onRemove={() => onRemove({ member: item, nextId: sorted[index + 1]?.id })}
                />
            )}
            ListHeaderComponent={<View>{header}</View>}
            ListEmptyComponent={<NoMembers isVisible={isReady && !isError} />}
            // The space is here: an empty slot adds only this at the end
            ListFooterComponent={<View className="gap-6 pt-6">{below}</View>}
            // Else the list scrolls when a person comes into the header, and hides them
            maintainVisibleContentPosition={{ disabled: true }}
            // On a device, the first tap after a search would only close the keyboard
            keyboardShouldPersistTaps="handled"
        />
    )
}

type AddMemberProps = Pick<GroupMembersProps, 'group' | 'onAdded' | 'searchInput'> & {
    members: GroupMember[]
    isReady: boolean
    isError: boolean
    onRetry: () => void
}

function AddMember(props: AddMemberProps) {
    const { group, onAdded, searchInput, members, isReady, isError, onRetry } = props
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
    if (isError) return <MembersFailure groupId={group.id} onRetry={onRetry} />
    return (
        <View className="gap-3 pb-3">
            <SearchField
                inputRef={searchInput}
                label="Add a person"
                placeholder="Add by name or email"
                value={query}
                onChange={setQuery}
                autoFocus={!isMobile}
            />
            <Candidates isVisible={isReady} query={query} members={members} onAdd={add} />
        </View>
    )
}

// The server refuses to give more rows for one query
const MOST_MEMBERS = 10_000

function MembersFailure({ groupId, onRetry }: { groupId: string; onRetry: () => void }) {
    const count = useMemberCount(groupId)
    const isTooLarge = count !== undefined && count > MOST_MEMBERS
    if (!isTooLarge) {
        return (
            <LoadFailure
                testID="group-members-failure"
                text="The members did not load."
                isVisible
                onRetry={onRetry}
            />
        )
    }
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
    if (isError) {
        return (
            <LoadFailure
                testID="group-persons-failure"
                text="The persons did not load."
                isVisible
                onRetry={retry}
            />
        )
    }
    if (!isReady) return null
    const candidates = candidatesOf(persons, members, query)
    if (candidates.length === 0) return <Note text="No person found" />
    const rows = candidates.map((person, index) => (
        <PersonRow
            key={person.id}
            testID={`group-candidate-${person.email}`}
            person={person}
            className={index === 0 ? '' : 'border-t border-border'}
        >
            <AddButton name={person.name || person.email || ''} onPress={() => onAdd(person)} />
        </PersonRow>
    ))
    return (
        <View className="overflow-hidden rounded-xl border border-border bg-surface">{rows}</View>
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

interface MemberRowProps {
    ref: Ref<ViewInstance> | undefined
    member: GroupMember
    isFirst: boolean
    isLast: boolean
    onRemove: () => void
}

function MemberRow({ ref, member, isFirst, isLast, onRemove }: MemberRowProps) {
    const top = isFirst ? 'rounded-t-xl border-t' : 'border-t'
    const bottom = isLast ? 'rounded-b-xl border-b' : ''
    return (
        <PersonRow
            testID={`group-member-${member.user?.email}`}
            person={{ ...member.user, id: member.userId, name: nameOfMember(member) }}
            isDisabled={member.user?.disabled}
            className={`border-x border-border bg-surface ${top} ${bottom}`}
        >
            <RowAction
                ref={ref}
                label={`Remove ${nameOfMember(member)}`}
                icon={X}
                onPress={onRemove}
            />
        </PersonRow>
    )
}

function NoMembers({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Note text="No members yet" />
}

const Note = ({ text }: { text: string }) => (
    <Text className="py-2 text-sm text-muted-foreground">{text}</Text>
)

interface PersonRowProps {
    testID: string
    person: { id: string; name: string; email?: string | null }
    isDisabled?: boolean
    /** The lines around the row. */
    className: string
    /** The button at the end. */
    children: ReactNode
}

function PersonRow({ testID, person, isDisabled = false, className, children }: PersonRowProps) {
    return (
        <View
            testID={testID}
            className={`min-h-14 flex-row items-center gap-3 py-1.5 pl-3 pr-2 ${className}`}
        >
            <View aria-hidden>
                <Avatar user={person} size={28} dimmed={isDisabled} />
            </View>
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
